# Renders speech jobs with Microsoft's neural voices via edge-tts (Edge's free read-aloud
# service). Called by tools/build-audio.mjs — not meant to be run by hand.
#   python tools/tts_render.py jobs.json audio_dir results.jsonl
# jobs.json: {"voices": {...}, "jobs": [{"key", "text", "code", "carrier"?: {"text", "target"}}]}
# Each result line: {"key", "f": file id, "m": [[charEnd, ms], ...], "s"/"e": sprite ms} or {"key", "error"}
import asyncio, hashlib, json, os, sys

import edge_tts

CONCURRENCY = 6


def file_id(voice_cfg, text):
    raw = f"{voice_cfg['voice']}|{voice_cfg.get('rate', '')}|{voice_cfg.get('pitch', '')}|{text}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:12]


async def synth(text, cfg):
    comm = edge_tts.Communicate(text, cfg["voice"], rate=cfg.get("rate", "+0%"), pitch=cfg.get("pitch", "+0Hz"), boundary="WordBoundary")
    audio = bytearray()
    bounds = []
    async for ch in comm.stream():
        if ch["type"] == "audio":
            audio += ch["data"]
        elif ch["type"] == "WordBoundary":
            bounds.append((ch["offset"] / 10_000, ch["duration"] / 10_000, ch["text"]))
    if not audio:
        raise RuntimeError("no audio returned")
    return bytes(audio), bounds


def char_marks(text, bounds):
    marks, cursor = [], 0
    for start, _dur, piece in bounds:
        i = text.find(piece, cursor)
        if i < 0:
            continue
        cursor = i + len(piece)
        marks.append([cursor, round(start)])
    return marks


async def render(job, voices, out_dir, sem):
    cfg = voices[job["code"]]
    carrier = job.get("carrier")
    text = carrier["text"] if carrier else job["text"]
    fid = file_id(cfg, text)
    path = os.path.join(out_dir, f"{fid}.mp3")
    async with sem:
        last = None
        for attempt in range(4):
            try:
                audio, bounds = await synth(text, cfg)
                with open(path, "wb") as f:
                    f.write(audio)
                res = {"key": job["key"], "f": fid}
                if carrier:
                    hit = next((b for b in bounds if b[2] == carrier["target"]), None)
                    if not hit:
                        return {"key": job["key"], "error": f"carrier did not isolate {carrier['target']}: {[b[2] for b in bounds]}"}
                    res["s"], res["e"] = round(hit[0]), round(hit[0] + hit[1] + 60)
                else:
                    res["m"] = char_marks(text, bounds)
                return res
            except Exception as e:  # network hiccup / throttling: back off and retry
                last = e
                await asyncio.sleep(2 * (attempt + 1))
        return {"key": job["key"], "error": repr(last)}


async def main():
    jobs_path, out_dir, results_path = sys.argv[1:4]
    spec = json.load(open(jobs_path, encoding="utf-8"))
    os.makedirs(out_dir, exist_ok=True)
    sem = asyncio.Semaphore(CONCURRENCY)
    done = 0
    with open(results_path, "a", encoding="utf-8") as out:
        tasks = [asyncio.create_task(render(j, spec["voices"], out_dir, sem)) for j in spec["jobs"]]
        for t in asyncio.as_completed(tasks):
            res = await t
            out.write(json.dumps(res, ensure_ascii=False) + "\n")
            out.flush()
            done += 1
            if done % 50 == 0 or done == len(tasks):
                print(f"  {done}/{len(tasks)}", flush=True)


asyncio.run(main())
