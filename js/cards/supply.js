// "More videos on the way": shown now and then when few videos have subtitles yet. Videos only join
// the feed once their subtitles are made (on your PC, by `npm run dev`); this card says how that's
// going and has the button that asks for more.
import { h } from '../ui.js';
import { shell, standardRail } from './base.js';
import { serverStatus } from '../subs.js';

export function supplyCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '🎬 Videos', emoji: '🎬', topics: ['movies'] });
  const status = h('p.supply-status', { 'aria-live': 'polite' });
  const btn = h('button.btn.primary.big', { onclick: async (e) => { e.stopPropagation(); btn.disabled = true; await app.moreVideos(); btn.disabled = false; draw(); } });
  body.append(h('div.supply',
    h('div.supply-emoji', { 'aria-hidden': 'true' }, '🎬'),
    h('h2', 'More videos on the way'),
    h('p.muted', 'Every video in your feed has tap-able Chinese subtitles, made on your PC (speech recognition + translation, about a minute each). Keep swiping meanwhile: drills, reels and stories fill in.'),
    status, btn));
  let timer = null;
  async function draw() {
    const { ready, library } = app.videoSupply();
    const st = await serverStatus();
    if (st?.enabled) {
      btn.textContent = '⬇️ Get subtitles for more videos';
      const now = st.current ? `Now: “${st.current.title.slice(0, 40)}” — ${st.current.stepText}.` : st.paused ? `Paused ${st.pausedMins} min (YouTube asked us to slow down).` : st.queued ? 'Next one starting…' : 'Waiting for work.';
      status.textContent = `${ready} videos ready so far. ${now}${st.queued ? ` ${st.queued} in line.` : ''}`;
    } else {
      btn.textContent = '🔄 Check for new videos';
      status.textContent = st ? `${ready} videos ready. Subtitles are off on this server (${st.reason || 'start it with npm run dev'}).`
        : `${ready} videos ready. New ones arrive when your PC (running npm run dev) sends them to this site.`;
    }
  }
  card.expected = 6000;
  card.activate = () => { draw(); clearInterval(timer); timer = setInterval(draw, 4000); };
  card.deactivate = () => { clearInterval(timer); };
  card.destroy = () => { clearInterval(timer); };
  standardRail(app, card);
  return card;
}
