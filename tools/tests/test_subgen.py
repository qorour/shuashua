"""Unit tests for tools/subgen.py's text and decision logic (no models needed). Run: python3 tools/tests/test_subgen.py"""
import os
import sys
import types
import unittest

sys.dont_write_bytecode = True  # don't leave tools/__pycache__ behind (it would end up in git)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import subgen  # noqa: E402

try:
    import numpy as np
except ImportError:  # the system Python may not have it; the project's .venv does
    np = None


def words(spec):
    """'So(0-0.3) I(0.3-0.5)…' helper: [(start, end, text)] from (text, start, end) tuples."""
    return [(s, e, t) for t, s, e in spec]


class Chunking(unittest.TestCase):
    def test_long_sentence_splits_at_comma_not_mid_phrase(self):
        ws = words([(' So', 0, .2), (' I', .2, .3), (' just', .3, .5), (' landed', .5, .8), (' in', .8, .9), (' Chengdu,', .9, 1.5),
                    (' and', 1.9, 2.0), (' the', 2.0, 2.1), (' first', 2.1, 2.3), (' thing', 2.3, 2.5), (' everyone', 2.5, 2.8), (' told', 2.8, 3.0),
                    (' me', 3.0, 3.1), (' to', 3.1, 3.2), (' try', 3.5, 3.7), (' was', 3.7, 3.9), (' hot', 3.9, 4.1), (' pot.', 4.1, 4.3)])
        out = subgen.chunk_words(ws, 'en')
        self.assertEqual([c['text'] for c in out], ['So I just landed in Chengdu,', 'and the first thing everyone told me to try was hot pot.'])

    def test_pause_splits(self):
        ws = words([(' Okay,', 0, .4), (' first', .4, .6), (' bite.', .6, 1.0), (' Oh', 3.0, 3.2), (' wow,', 3.2, 3.4), (' spicy.', 3.4, 4.0)])
        self.assertEqual(len(subgen.chunk_words(ws, 'en')), 2)

    def test_chinese_chunks_and_slivers(self):
        ws = words([('你', 0, .2), ('上次', .2, .5), ('吃', .5, .7), ('辣的', .7, 1.0), ('，', 1.0, 1.0), ('哭了', 1.1, 1.4), ('半个', 1.4, 1.7), ('小时。', 1.7, 2.4),
                    ('哇', 2.6, 2.8)])
        out = subgen.chunk_words(ws, 'zh')
        self.assertEqual(''.join(c['text'] for c in out), '你上次吃辣的，哭了半个小时。哇')
        self.assertTrue(all(subgen.han_count(c['text']) >= 2 for c in out))  # the lone 哇 joins its neighbour


class Text(unittest.TestCase):
    def test_norm_zh(self):
        self.assertEqual(subgen.norm_zh('我刚到成都 大家第一件事就让我试试火锅'), '我刚到成都，大家第一件事就让我试试火锅')
        self.assertEqual(subgen.norm_zh('请问,天安门怎么走?远吗?'), '请问，天安门怎么走？远吗？')
        self.assertEqual(subgen.norm_zh('好吃！！'), '好吃！')
        self.assertEqual(subgen.norm_zh('我用 iPhone 15 拍的'), '我用 iPhone 15 拍的')  # spaces around Latin words stay

    def test_parse_numbered(self):
        self.assertEqual(subgen.parse_numbered('1. 你好\n2、再见\n3) 谢谢', 3), ['你好', '再见', '谢谢'])
        self.assertEqual(subgen.parse_numbered('1. 你好\n3. 谢谢', 3), ['你好', None, '谢谢'])  # a missing line is visible


class Hallucinations(unittest.TestCase):
    def test_made_up_credits_and_pure_sign_offs_are_dropped(self):
        for t in ['Thanks for watching!', '请不吝点赞订阅转发打赏', '请不吝点赞 订阅 转发 打赏支持明镜与点点栏目', '字幕由Amara.org社区提供', '点赞订阅转发打赏', 'See you next time!']:
            self.assertTrue(subgen.is_hallucination(t), t)

    def test_real_sentences_that_mention_a_sign_off_word_are_kept(self):
        # Whisper segments can be 10–30 s of words: one 转发 must not delete the lot.
        self.assertFalse(subgen.is_hallucination('这条视频在网上被转发了几万次，我们去看看'))
        self.assertFalse(subgen.is_hallucination('我昨天订阅了一个新的频道，里面全是做饭的视频'))
        self.assertFalse(subgen.is_hallucination('Thanks for watching my cousin get married, it was a beautiful day in Chengdu'))
        self.assertFalse(subgen.is_hallucination('This place has been open since 1998.'))

    def test_a_sign_off_word_in_a_line_the_model_was_unsure_of_is_dropped(self):
        t = '这条视频在网上被转发了几万次，我们去看看'
        self.assertTrue(subgen.is_hallucination(t, avg_logprob=-1.0))
        self.assertTrue(subgen.is_hallucination(t, no_speech_prob=0.5))
        self.assertFalse(subgen.is_hallucination(t, avg_logprob=-0.3, no_speech_prob=0.05))

    def test_keep_segment_uses_the_same_rule(self):
        seg = lambda text, lp=-0.3, ns=0.05: types.SimpleNamespace(text=text, compression_ratio=1.2, avg_logprob=lp, no_speech_prob=ns)  # noqa: E731
        self.assertTrue(subgen.keep_segment(seg('这条视频在网上被转发了几万次，我们去看看')))
        self.assertFalse(subgen.keep_segment(seg('请不吝点赞订阅转发打赏')))
        self.assertFalse(subgen.keep_segment(seg('我们去看看', lp=-1.5)))  # low confidence


class Language(unittest.TestCase):
    def test_english_or_mandarin_whichever_scores_higher(self):
        self.assertEqual(subgen.choose_language({'en': 0.8, 'zh': 0.1}), {'lang': 'en'})
        self.assertEqual(subgen.choose_language({'en': 0.1, 'zh': 0.7, 'ja': 0.1}), {'lang': 'zh'})
        # Music-heavy intro: the top label can be anything, but these channels are English or Mandarin.
        self.assertEqual(subgen.choose_language({'nn': 0.4, 'en': 0.2, 'zh': 0.1}), {'lang': 'en'})
        self.assertEqual(subgen.choose_language({'en': 0.30, 'zh': 0.28}, hint='zh'), {'lang': 'zh'})  # near tie → the channel's usual language

    def test_cantonese_is_not_supported(self):
        v = subgen.choose_language({'yue': 0.7, 'zh': 0.2, 'en': 0.0})
        self.assertEqual(v['error'], 'language')
        self.assertIn('Cantonese', v['detail'])

    def test_confident_other_language_is_a_verdict(self):
        self.assertEqual(subgen.choose_language({'ko': 0.92, 'en': 0.02, 'zh': 0.01})['error'], 'language')

    def test_a_clearly_other_language_is_not_made_into_mandarin(self):
        # Japanese with a bit of zh-like sound: zh (0.22) is nowhere near the top, so no made-up Mandarin.
        v = subgen.choose_language({'ja': 0.7, 'zh': 0.22, 'en': 0.05})
        self.assertEqual(v['error'], 'language')
        self.assertIn('ja', v['detail'])
        self.assertEqual(subgen.choose_language({'ko': 0.6, 'en': 0.25, 'zh': 0.05})['error'], 'language')
        # Close enough to the top (or the top is weak, like music called "nn") → still English / Mandarin.
        self.assertEqual(subgen.choose_language({'ja': 0.5, 'zh': 0.4, 'en': 0.05}), {'lang': 'zh'})
        self.assertEqual(subgen.choose_language({'nn': 0.45, 'en': 0.2, 'zh': 0.1}), {'lang': 'en'})

    def test_all_scores_low_is_failed_not_no_speech(self):
        v = subgen.choose_language({'ko': 0.08, 'ja': 0.07, 'en': 0.05, 'zh': 0.04, 'nn': 0.03})
        self.assertEqual(v['error'], 'failed')  # tried again later, not "no speech" for 60 days
        self.assertEqual(subgen.choose_language({})['error'], 'failed')

    @unittest.skipUnless(np, 'numpy not installed here')
    def test_detection_listens_to_speech_and_survives_a_broken_detector(self):
        class Stub:
            def __init__(self, probs):
                self.probs, self.heard = probs, []

            def detect_language(self, audio, language_detection_segments=1):
                self.heard.append(len(audio))
                return 'xx', 0.0, list(self.probs.items())

        audio = np.zeros(SR_SECONDS * 16000, dtype='float32')
        spans = [(10.0, 20.0), (30.0, 50.0)]  # 30 s of speech in 60 s
        stub = Stub({'zh': 0.9, 'en': 0.05})
        original = subgen.whisper
        subgen.whisper = lambda name: stub
        try:
            self.assertEqual(subgen.detect_language(audio, spans, 'zh'), {'lang': 'zh'})
            self.assertEqual(stub.heard, [30 * 16000])  # only the speech, joined: not the first 30 s with the intro
            stub.probs = {'ko': 0.07, 'en': 0.04, 'zh': 0.03}  # a detector that is unsure of everything
            self.assertEqual(subgen.detect_language(audio, spans)['error'], 'failed')
            subgen.whisper = lambda name: (_ for _ in ()).throw(RuntimeError('model missing'))
            self.assertEqual(subgen.detect_language(audio, spans)['error'], 'failed')
        finally:
            subgen.whisper = original

    @unittest.skipUnless(np, 'numpy not installed here')
    def test_small_model_saying_mandarin_is_checked_with_the_mandarin_model(self):
        # "small" has no Cantonese: it hears Cantonese as Mandarin. The Mandarin model (which knows yue) decides.
        class Stub:
            def __init__(self, probs):
                self.probs, self.calls = probs, 0

            def detect_language(self, audio, language_detection_segments=1):
                self.calls += 1
                return 'xx', 0.0, list(self.probs.items())

        audio = np.zeros(SR_SECONDS * 16000, dtype='float32')
        spans = [(5.0, 35.0)]
        small, large = Stub({'zh': 0.8, 'en': 0.1}), Stub({'yue': 0.7, 'zh': 0.25})
        original = subgen.whisper
        subgen.whisper = lambda name: large if name == subgen.ASR_ZH else small
        try:
            v = subgen.detect_language(audio, spans, None)  # a custom video: no hint
            self.assertEqual(v['error'], 'language')
            self.assertIn('Cantonese', v['detail'])
            self.assertEqual((small.calls, large.calls), (1, 1))
            v = subgen.detect_language(audio, spans, 'en')  # a non-native channel: same
            self.assertEqual(v['error'], 'language')
            # real Mandarin: the second look agrees
            large.probs = {'zh': 0.85, 'en': 0.05}
            self.assertEqual(subgen.detect_language(audio, spans, None), {'lang': 'zh'})
            # English never needs the big model
            small.probs, large.calls = {'en': 0.9, 'zh': 0.05}, 0
            self.assertEqual(subgen.detect_language(audio, spans, None), {'lang': 'en'})
            self.assertEqual(large.calls, 0)
            # a Mandarin channel goes straight to the Mandarin model (one look, no small model)
            small.calls = 0
            self.assertEqual(subgen.detect_language(audio, spans, 'zh'), {'lang': 'zh'})
            self.assertEqual(small.calls, 0)
        finally:
            subgen.whisper = original


SR_SECONDS = 60


class Windows(unittest.TestCase):
    def test_picks_the_densest_stretch_after_the_intro(self):
        # 10 min video: chatter at the start (skipped as the intro), a quiet middle, a dense stretch at 300–380 s.
        spans = [(0, 40)] + [(s, s + 1.5) for s in range(100, 200, 20)] + [(300 + i * 4, 300 + i * 4 + 3.5) for i in range(20)]
        a, b = subgen.pick_window(spans, 600.0)
        self.assertGreaterEqual(a, 60)  # never the first 10 %
        self.assertLessEqual(abs(a - 300), 5)
        self.assertAlmostEqual(b - a, subgen.WINDOW_SECONDS, delta=0.01)

    def test_ties_start_early_and_the_window_stays_inside_the_video(self):
        a, b = subgen.pick_window([(8.0, 200.0)], 200.0)
        self.assertGreaterEqual(a, 20)  # after the first 10 %
        self.assertLessEqual(b, 200.0)
        a, b = subgen.pick_window([(150.0, 160.0)], 160.0)
        self.assertLessEqual(b, 160.0)
        self.assertGreater(b - a, 60)

    def test_a_short_gap_does_not_split_the_best_window(self):
        spans = [(100, 130), (135, 170), (172, 200)]
        a, b = subgen.pick_window(spans, 600.0)
        self.assertGreaterEqual(a, 95)  # the three bursts (one conversation) are one window, not three tiny ones
        self.assertLessEqual(a, 130)
        self.assertGreater(sum(max(0, min(e, b) - max(s, a)) for s, e in spans), 65)


if __name__ == '__main__':
    unittest.main(verbosity=1)
