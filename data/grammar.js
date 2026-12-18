// Grammar snacks: one pattern, a one-breath explanation, 2–3 examples worth remembering.
// level = HSK level where the pattern is usually taught.
export default [
  { id: 'g-le-change', level: 1, topics: ['language', 'daily'], title: '…了 = a change happened', pattern: 'sentence + 了',
    explain: 'A 了 at the very end of a sentence means "the situation is new now" — something changed.',
    examples: `
我[wǒ] 饿[è] 了[le]。 = I'm hungry now (I wasn't before).
下雨[xià yǔ] 了[le]！ = It's started raining!
我[wǒ] 不[bù] 想[xiǎng] 学[xué|to learn] 了[le]……开[kāi] 玩笑[wán xiào|joke] 的[de]！ = I don't want to study anymore… just kidding!` },
  { id: 'g-le-done', level: 1, topics: ['language', 'food'], title: 'Verb + 了 = done', pattern: 'V + 了 (+ object)',
    explain: 'Right after a verb, 了 marks a completed action. To say it did NOT happen, use 没(有) and drop the 了.',
    examples: `
我[wǒ] 买[mǎi] 了[le] 三[sān] 杯[bēi] 奶茶[nǎi chá]。 = I bought three milk teas.
你[nǐ] 吃[chī] 饭[fàn] 了[le] 吗[ma]？——还[hái] 没[méi] 吃[chī]。 = Have you eaten? — Not yet.` },
  { id: 'g-guo', level: 2, topics: ['language', 'travel'], title: 'Verb + 过 = have ever', pattern: 'V + 过',
    explain: 'Verb + 过 talks about experience: something you have done at some point in your life.',
    examples: `
你[nǐ] 去[qù] 过[guo] 中国[Zhōng guó] 吗[ma]？ = Have you ever been to China?
我[wǒ] 吃[chī] 过[guo] 臭豆腐[chòu dòu fu|stinky tofu]，一[yí] 次[cì] 就[jiù] 够[gòu|enough] 了[le]。 = I've had stinky tofu. Once was enough.` },
  { id: 'g-zai-doing', level: 2, topics: ['language', 'movies'], title: '在 / 正在 = doing right now', pattern: '(正)在 + V (+ 呢)',
    explain: 'Put 在 or 正在 before a verb for an action in progress. A 呢 at the end adds "right now!" energy.',
    examples: `
别[bié] 说话[shuō huà]，我[wǒ] 在[zài] 看[kàn] 电视剧[diàn shì jù] 呢[ne]！ = Shh, I'm watching my drama!
妈妈[mā ma] 打电话[dǎ diàn huà] 的[de] 时候[shí hou]，我[wǒ] 正在[zhèng zài] 打[dǎ] 游戏[yóu xì]。 = When Mom called, I was in the middle of a game.` },
  { id: 'g-bi', level: 2, topics: ['language', 'food'], title: 'A 比 B + adjective', pattern: 'A 比 B + adj (+ 多了 / 一点儿)',
    explain: 'A 比 B + adjective = "A is more ___ than B". Never add 很 — use 多了 (way more) or 一点儿 (a bit) instead.',
    examples: `
奶茶[nǎi chá] 比[bǐ] 咖啡[kā fēi] 好喝[hǎo hē]。 = Milk tea tastes better than coffee.
我[wǒ] 的[de] 猫[māo] 比[bǐ] 我[wǒ] 忙[máng] 多[duō] 了[le]。 = My cat is way busier than me.
今天[jīn tiān] 比[bǐ] 昨天[zuó tiān] 冷[lěng] 一点儿[yì diǎn r]。 = Today is a bit colder than yesterday.` },
  { id: 'g-yuelaiyue', level: 3, topics: ['language', 'daily'], title: '越来越 = more and more', pattern: '越来越 + adj / verb',
    explain: '越来越 + adjective = "getting more and more ___".',
    examples: `
我[wǒ] 的[de] 中文[Zhōng wén] 越来越[yuè lái yuè] 好[hǎo] 了[le]！ = My Chinese keeps getting better!
天气[tiān qì] 越来越[yuè lái yuè] 冷[lěng]，被子[bèi zi|duvet; blanket] 越来越[yuè lái yuè] 舒服[shū fu]。 = The colder it gets, the cozier the duvet gets.` },
  { id: 'g-yue-yue', level: 3, topics: ['language', 'food'], title: '越 A 越 B = the more… the more…', pattern: '越 A 越 B',
    explain: 'Two 越 link two things that grow together: "the more A, the more B".',
    examples: `
火锅[huǒ guō] 越[yuè] 辣[là] 越[yuè] 好吃[hǎo chī]。 = The spicier the hotpot, the tastier.
我[wǒ] 越[yuè] 想[xiǎng] 睡觉[shuì jiào]，越[yuè] 睡[shuì|to sleep] 不[bu] 着[zháo|(succeed in) falling asleep]。 = The more I want to sleep, the less I can fall asleep.` },
  { id: 'g-shi-de', level: 2, topics: ['language', 'travel'], title: '是…的 = it was (then / there / like that)', pattern: '是 + when/where/how + V + 的',
    explain: 'For something that already happened, 是…的 spotlights WHEN, WHERE or HOW it happened.',
    examples: `
你[nǐ] 是[shì] 怎么[zěn me] 来[lái] 的[de]？——我[wǒ] 是[shì] 坐[zuò] 地铁[dì tiě] 来[lái] 的[de]。 = How did you get here? — I came by subway.
这[zhè] 件[jiàn] 衣服[yī fu] 是[shì] 在[zài] 网上[wǎng shàng] 买[mǎi] 的[de]。 = I bought this shirt online.` },
  { id: 'g-ba', level: 3, topics: ['language', 'animals'], title: '把 = take the thing and…', pattern: 'S + 把 + thing + V + result',
    explain: '把 pulls the object in front of the verb to stress what you DID to it. The verb needs a "landing": 了, a result, or a place.',
    examples: `
我[wǒ] 把[bǎ] 蛋糕[dàn gāo] 吃[chī] 完[wán] 了[le]。 = I finished off the cake.
请[qǐng] 把[bǎ] 手机[shǒu jī] 放[fàng] 在[zài] 桌子[zhuō zi] 上[shàng]。 = Please put your phone on the table.
猫[māo] 把[bǎ] 我[wǒ] 的[de] 杯子[bēi zi] 推[tuī|to push] 下去[xià qu|down (off)] 了[le]。 = The cat pushed my cup off the table.` },
  { id: 'g-bei', level: 3, topics: ['language', 'work'], title: '被 = got (done to)', pattern: 'thing + 被 + (doer) + V',
    explain: '被 makes a passive sentence — usually for something unlucky that happened to you.',
    examples: `
我[wǒ] 的[de] 奶茶[nǎi chá] 被[bèi] 室友[shì yǒu] 喝[hē] 了[le]！ = My milk tea got drunk by my roommate!
他[tā] 被[bèi] 老板[lǎo bǎn] 叫[jiào] 去[qù] 加班[jiā bān] 了[le]。 = He got pulled into overtime by the boss.` },
  { id: 'g-yinwei-suoyi', level: 2, topics: ['language', 'relationships'], title: '因为…所以… = because… so…', pattern: '因为 A，所以 B',
    explain: 'Unlike English, Chinese happily uses BOTH halves: because…, so….',
    examples: `
因为[yīn wèi] 今天[jīn tiān] 下雨[xià yǔ]，所以[suǒ yǐ] 我[wǒ] 不[bù] 想[xiǎng] 出去[chū qu|to go out]。 = It's raining today, so I don't want to go out.
因为[yīn wèi] 他[tā] 很[hěn] 帅[shuài|handsome]，所以[suǒ yǐ] 大家[dà jiā] 都[dōu] 原谅[yuán liàng|to forgive] 他[tā] 迟到[chí dào]。 = Because he's handsome, everyone forgives him for being late.` },
  { id: 'g-suiran-danshi', level: 2, topics: ['language', 'food'], title: '虽然…但是… = although…', pattern: '虽然 A，但是 B',
    explain: '"Although A, (but) B" — keep the 但是 even though English drops "but".',
    examples: `
虽然[suī rán] 很[hěn] 贵[guì]，但是[dàn shì] 真[zhēn] 的[de] 很[hěn] 好吃[hǎo chī]。 = It's expensive, but it's really delicious.
虽然[suī rán] 我[wǒ] 学[xué] 了[le] 两[liǎng] 年[nián]，但是[dàn shì] 还是[hái shi] 听[tīng] 不[bu] 懂[dǒng] 我[wǒ] 奶奶[nǎi nai]。 = I've studied two years, but I still can't understand my grandma.` },
  { id: 'g-ruguo-jiu', level: 3, topics: ['language', 'sports'], title: '如果…就… = if… then…', pattern: '如果 A，(S) 就 B',
    explain: '如果 sets the condition; 就 (after the subject) introduces the result.',
    examples: `
如果[rú guǒ] 明天[míng tiān] 不[bú] 下雨[xià yǔ]，我们[wǒ men] 就[jiù] 去[qù] 爬山[pá shān]。 = If it doesn't rain tomorrow, we'll go hiking.
如果[rú guǒ] 你[nǐ] 饿[è] 了[le]，冰箱[bīng xiāng] 里[lǐ] 有[yǒu] 饺子[jiǎo zi]。 = If you get hungry, there are dumplings in the fridge.` },
  { id: 'g-budan-erqie', level: 3, topics: ['language', 'music'], title: '不但…而且… = not only… but also…', pattern: '不但 A，而且 B',
    explain: 'Stack two good (or bad) things: not only A, but also B.',
    examples: `
这[zhè] 家[jiā] 店[diàn|shop] 不但[bú dàn] 便宜[pián yi]，而且[ér qiě] 很[hěn] 好吃[hǎo chī]。 = This place isn't just cheap — it's delicious too.
他[tā] 不但[bú dàn] 会[huì] 说[shuō] 中文[Zhōng wén]，而且[ér qiě] 会[huì] 唱[chàng] 中文[Zhōng wén] 歌[gē]。 = He not only speaks Chinese, he sings Chinese songs too.` },
  { id: 'g-yibian', level: 3, topics: ['language', 'tech'], title: '一边…一边… = while', pattern: '一边 V1，一边 V2',
    explain: 'Two actions at the same time.',
    examples: `
我[wǒ] 喜欢[xǐ huan] 一边[yì biān] 吃[chī] 饭[fàn]，一边[yì biān] 看[kàn] 视频[shì pín]。 = I like watching videos while I eat.
别[bié] 一边[yì biān] 走路[zǒu lù|to walk] 一边[yì biān] 看[kàn] 手机[shǒu jī]！ = Don't look at your phone while walking!` },
  { id: 'g-chule', level: 3, topics: ['language', 'food'], title: '除了…以外 = besides / except', pattern: '除了 A (以外)，还… / 都…',
    explain: 'With 还 it means "besides A, also…". With 都 it means "except A, all…".',
    examples: `
除了[chú le] 中文[Zhōng wén] 以外[yǐ wài|besides; apart from]，我[wǒ] 还[hái] 在[zài] 学[xué] 日语[Rì yǔ|Japanese (language)]。 = Besides Chinese, I'm also learning Japanese.
除了[chú le] 香菜[xiāng cài|cilantro] 以外[yǐ wài]，我[wǒ] 什么[shén me] 都[dōu] 吃[chī]。 = I eat everything except cilantro.` },
  { id: 'g-xian-zai', level: 3, topics: ['language', 'daily'], title: '先…再 / 然后… = first… then…', pattern: '先 A，再 / 然后 B',
    explain: 'Put steps in order: 先 (first), then 再 or 然后.',
    examples: `
先[xiān] 洗[xǐ] 手[shǒu|hand]，再[zài] 吃[chī] 饭[fàn]！ = Wash your hands first, then eat!
我[wǒ] 先[xiān] 看[kàn] 一[yì] 集[jí|episode]，然后[rán hòu] 写[xiě] 作业[zuò yè]。 = I'll watch one episode first, then do homework.` },
  { id: 'g-you-you', level: 3, topics: ['language', 'animals'], title: '又…又… = both… and…', pattern: '又 adj1 又 adj2',
    explain: 'Two qualities at once, usually both positive or both negative.',
    examples: `
这[zhè] 只[zhī] 熊猫[xióng māo] 又[yòu] 胖[pàng] 又[yòu] 可爱[kě ài]。 = This panda is chubby AND cute.
外卖[wài mài] 又[yòu] 快[kuài] 又[yòu] 方便[fāng biàn]，可是[kě shì|but] 不[bú] 太[tài] 健康[jiàn kāng]。 = Delivery is fast and convenient, but not very healthy.` },
  { id: 'g-de-complement', level: 2, topics: ['language', 'music'], title: 'Verb + 得 + how well', pattern: 'V + 得 + adj',
    explain: '得 after a verb describes HOW WELL it is done. With an object, say the verb twice: 唱歌唱得…',
    examples: `
你[nǐ] 说[shuō] 得[de] 太[tài] 快[kuài] 了[le]！ = You're speaking too fast!
他[tā] 唱歌[chàng gē] 唱[chàng] 得[de] 很[hěn] 好[hǎo]，跳舞[tiào wǔ] 跳[tiào|to jump; to dance] 得[de] 更[gèng] 好[hǎo]。 = He sings well and dances even better.` },
  { id: 'g-hui-neng-keyi', level: 2, topics: ['language', 'sports'], title: '会 vs 能 vs 可以', pattern: '会 skill · 能 able · 可以 allowed',
    explain: '会 = a skill you learned (or "will"). 能 = physically able / circumstances allow. 可以 = permitted / okay.',
    examples: `
我[wǒ] 会[huì] 游泳[yóu yǒng]，可是[kě shì] 今天[jīn tiān] 感冒[gǎn mào] 了[le]，不[bù] 能[néng] 游[yóu|to swim]。 = I can swim, but I have a cold today so I can't.
这儿[zhè r] 可以[kě yǐ] 拍照[pāi zhào|to take photos] 吗[ma]？ = Is it okay to take photos here?` },
  { id: 'g-yao-le', level: 2, topics: ['language', 'movies'], title: '(快)要…了 = about to', pattern: '(快)要 + V + 了',
    explain: 'Something is about to happen.',
    examples: `
快[kuài] 走[zǒu] 吧[ba]，电影[diàn yǐng] 要[yào] 开始[kāi shǐ] 了[le]！ = Hurry, the movie's about to start!
我[wǒ] 的[de] 手机[shǒu jī] 快[kuài] 没[méi] 电[diàn] 了[le]。 = My phone's about to die.` },
  { id: 'g-jiu-cai', level: 3, topics: ['language', 'work'], title: '就 (early) vs 才 (late)', pattern: 'time + 就 / 才 + V',
    explain: '就 = sooner or easier than expected. 才 = later or harder than expected.',
    examples: `
他[tā] 八[bā] 点[diǎn] 就[jiù] 来[lái] 了[le]。 = He was here by 8 already (early!).
他[tā] 十[shí] 点[diǎn] 才[cái] 来[lái]。 = He didn't show up until 10 (late!).
我[wǒ] 学[xué] 了[le] 三[sān] 年[nián]，才[cái] 敢[gǎn|to dare] 跟[gēn] 中国[Zhōng guó] 人[rén] 说[shuō] 中文[Zhōng wén]。 = It took me three years to dare to speak Chinese with Chinese people.` },
  { id: 'g-youdianr', level: 2, topics: ['language', 'shopping'], title: '有点儿 vs 一点儿', pattern: '有点儿 + adj · adj + 一点儿',
    explain: '有点儿 + adjective = "a bit (too) ___" — usually a complaint. Adjective + 一点儿 = "a bit more ___" — often a request.',
    examples: `
这[zhè] 件[jiàn] 衣服[yī fu] 有点儿[yǒu diǎn r] 贵[guì]。 = This shirt is a bit pricey.
能[néng] 便宜[pián yi] 一点儿[yì diǎn r] 吗[ma]？ = Could you make it a bit cheaper?` },
  { id: 'g-haishi-huozhe', level: 3, topics: ['language', 'food'], title: '还是 vs 或者 = or', pattern: 'question: 还是 · statement: 或者',
    explain: 'Both mean "or". In questions use 还是; in statements use 或者.',
    examples: `
你[nǐ] 喝[hē] 茶[chá] 还是[hái shi] 咖啡[kā fēi]？ = Tea or coffee?
周末[zhōu mò] 我[wǒ] 去[qù] 爬山[pá shān] 或者[huò zhě] 游泳[yóu yǒng]。 = On weekends I go hiking or swimming.` },
  { id: 'g-gen-yiyang', level: 3, topics: ['language', 'animals'], title: 'A 跟 B 一样 = same as', pattern: 'A 跟 B 一样 (+ adj)',
    explain: 'A is the same as B — add an adjective to say "as ___ as".',
    examples: `
我[wǒ] 的[de] 手机[shǒu jī] 跟[gēn] 你[nǐ] 的[de] 一样[yí yàng]！ = My phone's the same as yours!
他[tā] 跟[gēn] 熊猫[xióng māo] 一样[yí yàng] 喜欢[xǐ huan] 睡觉[shuì jiào]。 = He loves sleeping as much as a panda.` },
  { id: 'g-result', level: 2, topics: ['language', 'daily'], title: 'Result complements: 懂 · 完 · 到', pattern: 'V + result',
    explain: 'A second word after the verb tells the RESULT: 听懂 = hear → understand, 找到 = look → find, 写完 = write → finish.',
    examples: `
我[wǒ] 听[tīng] 懂[dǒng] 了[le]！ = I understood it!
我[wǒ] 找[zhǎo] 了[le] 很[hěn] 久[jiǔ]，可是[kě shì] 没[méi] 找[zhǎo] 到[dào]。 = I looked for ages but didn't find it.
作业[zuò yè] 写[xiě] 完[wán] 了[le] 吗[ma]？ = Is the homework finished?` },
  { id: 'g-three-de', level: 3, topics: ['language', 'animals'], title: 'The three "de": 的 · 得 · 地', pattern: '的 noun · 得 how-well · 地 how',
    explain: 'All read "de": 的 before nouns (我的猫), 得 after verbs for how well (跑得快), 地 after a describing word before a verb (慢慢地走).',
    examples: `
我[wǒ] 的[de] 猫[māo] 跑[pǎo|to run] 得[de] 很[hěn] 快[kuài]。 = My cat runs fast.
它[tā] 慢慢[màn man|slowly] 地[de] 走[zǒu] 过来[guò lai|to come over]，坐[zuò] 在[zài] 我[wǒ] 的[de] 电脑[diàn nǎo] 上[shàng]。 = It slowly walked over and sat on my laptop.` },
  { id: 'g-ba-particle', level: 2, topics: ['language', 'relationships'], title: '吧 = let\'s / …right?', pattern: 'sentence + 吧',
    explain: '吧 softens a sentence: a suggestion ("let\'s…") or checking a guess ("…right?").',
    examples: `
我们[wǒ men] 走[zǒu] 吧[ba]！ = Let's go!
你[nǐ] 是[shì] 美国[Měi guó|@the USA] 人[rén] 吧[ba]？ = You're American, right?` },
  { id: 'g-duration', level: 2, topics: ['language', 'tech'], title: 'How long goes after the verb', pattern: 'V + 了 + duration (+ object)',
    explain: 'The length of time comes AFTER the verb: 学了两年 = studied for two years.',
    examples: `
我[wǒ] 学[xué] 了[le] 两[liǎng] 年[nián] 中文[Zhōng wén]。 = I've studied Chinese for two years.
我[wǒ] 每天[měi tiān] 刷[shuā|to scroll (a feed); to brush] 三[sān] 个[gè] 小时[xiǎo shí] 手机[shǒu jī]…… = I scroll my phone three hours a day…` },
  { id: 'g-direction', level: 3, topics: ['language', 'daily'], title: '来 / 去 = toward / away', pattern: 'V + 来 / 去',
    explain: '来 = toward the speaker, 去 = away. 进来 come in · 出去 go out · 回来 come back.',
    examples: `
外面[wài miàn|outside] 太[tài] 冷[lěng] 了[le]，快[kuài] 进来[jìn lai|to come in]！ = It's freezing out there, come in!
你[nǐ] 什么[shén me] 时候[shí hou] 回来[huí lai|to come back]？ = When are you coming back?` },
];
