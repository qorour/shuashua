import { clipCard } from './clip.js';
import { grammarCard, slangCard, hanziCard } from './lesson.js';
import { videoCard } from './video.js';
import { quizCard, reviewCard, checkinCard, toneCard, milestoneCard } from './interactive.js';
import { speakCard } from './speak.js';
import { pictureCard } from './picture.js';
import { listenCard, speedCard, measureCard } from './drills.js';
import { supplyCard } from './supply.js';
import { starredCard } from './starred.js';

const FACTORIES = {
  clip: clipCard, fact: clipCard, grammar: grammarCard, slang: slangCard, idiom: slangCard, hanzi: hanziCard,
  video: videoCard, quiz: quizCard, review: reviewCard, checkin: checkinCard, tone: toneCard, milestone: milestoneCard, speak: speakCard, picture: pictureCard,
  reel: clipCard, listen: listenCard, speed: speedCard, measure: measureCard, supply: supplyCard, starred: starredCard,
};

export function createCard(app, spec) {
  const make = FACTORIES[spec.type];
  if (!make) throw new Error(`Unknown card type ${spec.type}`);
  return make(app, spec);
}
