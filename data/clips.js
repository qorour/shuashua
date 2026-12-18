// Story & dialogue clips — the core of the feed. Format: see js/text.js.
// cast: speaker → "emoji|voice" (m = male, f = female, c = child, o = older).
// Lines without a speaker are narration. Every clip ends on a little punchline.
export default [
  // ───────────── FOOD ─────────────
  {
    id: 'food-hotpot-or-bbq', kind: 'dialogue', topics: ['food', 'relationships'], emoji: '🍲',
    title: '火锅[huǒ guō] 还是[hái shi] 烧烤[shāo kǎo]？', en: 'Hotpot or BBQ?',
    cast: { A: '🧑|m', B: '👩|f' },
    lines: `
A: 今天[jīn tiān] 晚上[wǎn shang] 我们[wǒ men] 吃[chī] 什么[shén me]？ = What are we eating tonight?
B: 火锅[huǒ guō] 还是[hái shi] 烧烤[shāo kǎo]？ = Hotpot or BBQ?
A: 火锅[huǒ guō]！ 我[wǒ] 想[xiǎng] 吃[chī] 辣[là] 的[de]。 = Hotpot! I want something spicy.
B: 你[nǐ] 上次[shàng cì|last time] 吃[chī] 辣[là] 的[de]，哭[kū] 了[le] 半[bàn] 个[gè] 小时[xiǎo shí]。 = Last time you ate spicy food, you cried for half an hour.
A: 那[nà] 是[shì] 因为[yīn wèi] 太[tài] 好吃[hǎo chī] 了[le]！ = That's because it was too delicious!
B: 好[hǎo] 吧[ba]，我[wǒ] 带[dài] 纸[zhǐ|paper; tissues]。 = Fine. I'll bring tissues.
`,
  },
  {
    id: 'food-bubble-tea', kind: 'dialogue', topics: ['food', 'shopping'], emoji: '🧋',
    title: '奶茶[nǎi chá] 店[diàn|shop; store]', en: 'At the bubble tea shop',
    cast: { A: '🧑|m', B: '👩‍🍳|f' },
    lines: `
A: 你[nǐ] 好[hǎo]，我[wǒ] 要[yào] 一[yì] 杯[bēi] 奶茶[nǎi chá]。 = Hi, I'd like a milk tea.
B: 要[yào] 大[dà] 杯[bēi] 还是[hái shi] 小[xiǎo] 杯[bēi]？ = Large or small?
A: 大[dà] 杯[bēi]，少[shǎo] 糖[táng|sugar]，多[duō] 冰[bīng|ice]。 = Large, less sugar, extra ice.
B: 好[hǎo] 的[de]。 一共[yí gòng] 十[shí] 八[bā] 块[kuài]。 = Okay. That's 18 yuan altogether.
A: 十[shí] 八[bā] 块[kuài]？ 比[bǐ] 咖啡[kā fēi] 还[hái] 贵[guì]！ = 18 yuan? That's pricier than coffee!
B: 但是[dàn shì] 比[bǐ] 咖啡[kā fēi] 好喝[hǎo hē]。 = But it tastes better than coffee.
A: ……好[hǎo] 吧[ba]，再[zài] 来[lái] 一[yì] 杯[bēi]。 = …Fine. Make it two.
`,
  },
  {
    id: 'food-moms-dumplings', kind: 'story', topics: ['food', 'relationships', 'culture'], emoji: '🥟',
    title: '妈妈[mā ma] 的[de] 饺子[jiǎo zi]', en: "Mom's dumplings",
    lines: `
我[wǒ] 妈妈[mā ma] 包[bāo] 的[de] 饺子[jiǎo zi] 是[shì] 世界上[shì jiè shang] 最[zuì] 好吃[hǎo chī] 的[de]。 = The dumplings my mom makes are the best in the world.
每[měi] 年[nián] 春节[Chūn jié]，我们[wǒ men] 一[yì] 家[jiā] 人[rén] 一起[yì qǐ] 包[bāo] 饺子[jiǎo zi]。 = Every Spring Festival, our whole family makes dumplings together.
我[wǒ] 包[bāo] 的[de] 饺子[jiǎo zi] 都[dōu] 很[hěn] 奇怪[qí guài]。 = The dumplings I make all look weird.
妈妈[mā ma] 说[shuō]：“没关系[méi guān xi]，好吃[hǎo chī] 就[jiù] 行[xíng]。” = Mom says: "It's fine, as long as they taste good."
可是[kě shì|but] 我[wǒ] 的[de] 饺子[jiǎo zi]……一[yí] 下[xià] 水[shuǐ] 就[jiù] 破[pò|to break; to burst] 了[le]。 = But my dumplings… burst the moment they hit the water.
`,
  },
  {
    id: 'food-mild-spicy', kind: 'dialogue', topics: ['food', 'humor', 'travel'], emoji: '🌶️',
    title: '微辣[wēi là|"mild" spicy]', en: '"Mild" spicy',
    cast: { A: '🧑|m', B: '🧑‍🍳|f' },
    lines: `
A: 服务员[fú wù yuán]，这个[zhè ge] 菜[cài] 辣[là] 吗[ma]？ = Waiter, is this dish spicy?
B: 不[bú] 辣[là]，是[shì] 微辣[wēi là]。 = Not spicy. It's "mild."
A: 好[hǎo]，那[nà] 我[wǒ] 要[yào] 这个[zhè ge]。 = Okay, then I'll have this one.
五[wǔ] 分钟[fēn zhōng] 以后[yǐ hòu]…… = Five minutes later…
A: 水[shuǐ]！ 水[shuǐ]！ 我[wǒ] 要[yào] 水[shuǐ]！ = Water! Water! I need water!
B: 在[zài] 四川[Sì chuān|@Sichuan]，这个[zhè ge] 真[zhēn] 的[de] 是[shì] 微辣[wēi là]。 = In Sichuan, this really is "mild."
`,
  },
  {
    id: 'food-midnight-delivery', kind: 'story', topics: ['food', 'daily', 'tech'], emoji: '🛵',
    title: '半夜[bàn yè|midnight] 的[de] 外卖[wài mài]', en: 'Midnight delivery',
    lines: `
晚上[wǎn shang] 十[shí] 二[èr] 点[diǎn]，我[wǒ] 饿[è] 了[le]。 = Midnight. I'm hungry.
冰箱[bīng xiāng] 里[lǐ] 只[zhǐ] 有[yǒu] 一[yì] 瓶[píng|bottle (measure)] 水[shuǐ]。 = There's only one bottle of water in the fridge.
我[wǒ] 打开[dǎ kāi|to open] 手机[shǒu jī]，点[diǎn] 了[le] 外卖[wài mài]。 = I opened my phone and ordered delivery.
三[sān] 十[shí] 分钟[fēn zhōng] 以后[yǐ hòu]，有[yǒu] 人[rén] 敲门[qiāo mén|to knock on the door]。 = Thirty minutes later, someone knocked.
外卖[wài mài] 小哥[xiǎo gē|delivery guy (lit. little bro)] 说[shuō]：“您[nín] 的[de] 炸鸡[zhá jī|fried chicken]，还[hái] 有[yǒu] 一[yì] 张[zhāng] 纸条[zhǐ tiáo|note]。” = The delivery guy said: "Your fried chicken — and a note."
纸条[zhǐ tiáo] 上[shàng] 写[xiě] 着[zhe]：“早[zǎo|early] 点儿[diǎn r|a bit] 睡[shuì|to sleep] 吧[ba]！” = The note said: "Get to bed a bit earlier!"
`,
  },

  // ───────────── TRAVEL ─────────────
  {
    id: 'travel-tiananmen', kind: 'dialogue', topics: ['travel', 'humor'], emoji: '🚇',
    title: '天安门[Tiān ān mén|@Tian\'anmen] 怎么[zěn me] 走[zǒu]？', en: "How do I get to Tian'anmen?",
    cast: { A: '🧳|f', B: '👴|o' },
    lines: `
A: 请问[qǐng wèn|excuse me, may I ask]，天安门[Tiān ān mén] 怎么[zěn me] 走[zǒu]？ 远[yuǎn] 吗[ma]？ = Excuse me, how do I get to Tian'anmen? Is it far?
B: 不[bù] 远[yuǎn]，一点儿[yì diǎn r] 也[yě] 不[bù] 远[yuǎn]。 = Not far. Not far at all.
A: 我[wǒ] 要[yào] 坐[zuò] 地铁[dì tiě] 吗[ma]？ = Do I need to take the subway?
B: 不[bú] 用[yòng]。 你[nǐ] 往[wǎng] 后[hòu|back; behind] 看[kàn]。 = No need. Look behind you.
A: 啊[a]！ 天安门[Tiān ān mén] 就[jiù] 在[zài] 我[wǒ] 后面[hòu miàn]！ = Ah! Tian'anmen is right behind me!
B: 欢迎[huān yíng] 来到[lái dào|to arrive at] 北京[Běi jīng]！ = Welcome to Beijing!
`,
  },
  {
    id: 'travel-bullet-train', kind: 'story', topics: ['travel', 'tech'], emoji: '🚄',
    title: '坐[zuò] 高铁[gāo tiě]', en: 'Taking the bullet train',
    lines: `
从[cóng] 北京[Běi jīng] 到[dào] 上海[Shàng hǎi|@Shanghai]，有[yǒu] 一[yì] 千[qiān] 三[sān] 百[bǎi] 多[duō] 公里[gōng lǐ|kilometer]。 = From Beijing to Shanghai is over 1,300 km.
坐[zuò] 飞机[fēi jī] 要[yào] 两[liǎng] 个[gè] 多[duō] 小时[xiǎo shí]，坐[zuò] 高铁[gāo tiě] 要[yào] 四[sì] 个[gè] 多[duō] 小时[xiǎo shí]。 = By plane it's 2+ hours; by bullet train, 4+ hours.
可是[kě shì] 高铁[gāo tiě] 站[zhàn] 在[zài] 城市[chéng shì] 里[lǐ]，不[bú] 用[yòng] 很[hěn] 早[zǎo] 就[jiù] 到[dào]。 = But the stations are in the city, so you don't have to arrive super early.
而且[ér qiě] 车[chē|vehicle; train] 上[shàng] 可以[kě yǐ] 上网[shàng wǎng]、 看[kàn] 电影[diàn yǐng]。 = And you can go online and watch movies on board.
最[zuì] 重要[zhòng yào] 的[de] 是[shì]——不[bú] 会[huì] 晚点[wǎn diǎn|to be delayed]！ ……一般[yì bān] 不[bú] 会[huì]。 = Most importantly — no delays! …Usually.
`,
  },
  {
    id: 'travel-great-wall', kind: 'dialogue', topics: ['travel', 'culture', 'sports'], emoji: '🏯',
    title: '不[bú] 到[dào] 长城[Cháng chéng] 非[fēi|not (literary)] 好汉[hǎo hàn|true hero]', en: "You're not a hero till you've climbed the Great Wall",
    cast: { A: '🥵|m', B: '🧗|f' },
    lines: `
A: 我[wǒ] 不[bù] 行[xíng] 了[le]…… 我们[wǒ men] 已经[yǐ jīng] 爬[pá|to climb] 了[le] 两[liǎng] 个[gè] 小时[xiǎo shí] 了[le]！ = I can't go on… we've been climbing for two hours!
B: 加油[jiā yóu]！ 中国[Zhōng guó] 人[rén] 说[shuō]：不[bú] 到[dào] 长城[Cháng chéng] 非[fēi] 好汉[hǎo hàn]！ = Come on! Chinese people say: you're no hero until you reach the Great Wall!
A: 可是[kě shì] 我们[wǒ men] 已经[yǐ jīng] 在[zài] 长城[Cháng chéng] 上[shàng] 了[le]！ = But we're already ON the Great Wall!
B: 对[duì]，所以[suǒ yǐ] 你[nǐ] 已经[yǐ jīng] 是[shì] 好汉[hǎo hàn] 了[le]。 = Right — so you're already a hero.
A: 那[nà] 好汉[hǎo hàn] 想[xiǎng] 坐[zuò] 缆车[lǎn chē|cable car] 下去[xià qu|to go down]。 = Then this hero would like the cable car down.
`,
  },
  {
    id: 'travel-one-bed', kind: 'dialogue', topics: ['travel', 'work', 'humor'], emoji: '🏨',
    title: '只[zhǐ] 有[yǒu] 大[dà] 床[chuáng|bed] 房[fáng|room]', en: 'Only king beds left',
    cast: { A: '🧑‍💼|m', B: '💁|f' },
    lines: `
A: 你[nǐ] 好[hǎo]，我[wǒ] 订[dìng|to book] 了[le] 一[yí] 个[gè] 房间[fáng jiān]。 = Hello, I booked a room.
B: 好[hǎo] 的[de]，请[qǐng] 给[gěi] 我[wǒ] 看[kàn] 一下[yí xià] 您[nín] 的[de] 护照[hù zhào]。 = Sure — may I see your passport?
A: 给[gěi] 您[nín]。 我[wǒ] 要[yào] 两[liǎng] 张[zhāng] 床[chuáng] 的[de] 房间[fáng jiān]。 = Here you go. I want a room with two beds.
B: 对不起[duì bu qǐ]，只[zhǐ] 有[yǒu] 大[dà] 床[chuáng] 房[fáng] 了[le]。 = Sorry, only king-bed rooms are left.
A: 可是[kě shì] 我[wǒ] 是[shì] 跟[gēn] 我[wǒ] 老板[lǎo bǎn] 一起[yì qǐ] 来[lái] 的[de]…… = But I came here with my boss…
B: ……我[wǒ] 再[zài] 找[zhǎo] 找[zhao]。 = …Let me look again.
`,
  },

  // ───────────── GAMING ─────────────
  {
    id: 'gaming-one-more-match', kind: 'story', topics: ['gaming', 'daily', 'humor'], emoji: '🎮',
    title: '再[zài] 玩[wán] 一[yì] 局[jú|round; match]', en: 'Just one more match',
    lines: `
晚上[wǎn shang] 十[shí] 点[diǎn]，我[wǒ] 说[shuō]：“再[zài] 玩[wán] 一[yì] 局[jú]，就[jiù] 睡觉[shuì jiào]。” = 10 PM. I said: "One more match, then bed."
十[shí] 一[yī] 点[diǎn]：“这[zhè] 局[jú] 输[shū] 了[le]，再[zài] 来[lái] 一[yì] 局[jú]。” = 11 PM: "Lost that one. One more."
十[shí] 二[èr] 点[diǎn]：“赢[yíng] 了[le]！ 手感[shǒu gǎn|touch; form] 太[tài] 好[hǎo] 了[le]，再[zài] 来[lái]！” = Midnight: "Won! I'm on fire, again!"
早上[zǎo shang] 六[liù] 点[diǎn]，鸟[niǎo] 开始[kāi shǐ] 唱歌[chàng gē] 了[le]。 = 6 AM. The birds started singing.
我[wǒ] 看[kàn] 了[le] 看[kan] 窗外[chuāng wài|outside the window]：“……再[zài] 玩[wán] 一[yì] 局[jú]？” = I glanced out the window: "…one more match?"
`,
  },
  {
    id: 'gaming-noodle-teammate', kind: 'dialogue', topics: ['gaming', 'humor', 'food'], emoji: '🕹️',
    title: '我[wǒ] 的[de] 队友[duì yǒu]', en: 'My teammate',
    cast: { A: '😱|m', B: '🍜|m' },
    lines: `
A: 快[kuài] 来[lái] 帮[bāng|to help] 我[wǒ]！ 我[wǒ] 要[yào] 死[sǐ|to die] 了[le]！ = Come help me, quick! I'm about to die!
B: 等[děng] 一下[yí xià]，我[wǒ] 在[zài] 吃[chī] 面[miàn|noodles]。 = Hold on, I'm eating noodles.
A: 你[nǐ] 在[zài] 打[dǎ] 游戏[yóu xì] 还是[hái shi] 在[zài] 吃[chī] 饭[fàn]？ = Are you gaming or eating?
B: 都[dōu] 是[shì]。 我[wǒ] 一边[yì biān] 吃[chī] 一边[yì biān] 玩[wán]。 = Both. I eat while I play.
A: 我们[wǒ men] 输[shū] 了[le]！！ = We LOST!!
B: 没关系[méi guān xi]，面[miàn] 很[hěn] 好吃[hǎo chī]。 = It's fine. The noodles are great.
`,
  },
  {
    id: 'gaming-gacha', kind: 'story', topics: ['gaming', 'work', 'humor'], emoji: '🎰',
    title: '抽卡[chōu kǎ|gacha pulls]', en: 'Gacha pulls',
    lines: `
这个[zhè ge] 月[yuè] 的[de] 工资[gōng zī]，我[wǒ] 花[huā] 了[le] 一半[yí bàn|half] 在[zài] 游戏[yóu xì] 里[lǐ]。 = I spent half this month's salary in a game.
我[wǒ] 只[zhǐ] 想[xiǎng] 要[yào] 一[yí] 个[gè] 角色[jué sè|character (in a game)]。 = I only wanted one character.
抽[chōu|to draw; to pull] 了[le] 九[jiǔ] 十[shí] 次[cì]，都[dōu] 没有[méi yǒu]。 = Ninety pulls. Nothing.
我[wǒ] 的[de] 朋友[péng you] 只[zhǐ] 抽[chōu] 了[le] 一[yí] 次[cì]，就[jiù] 有[yǒu] 了[le]。 = My friend pulled once and got it.
现在[xiàn zài] 我[wǒ] 不[bù] 想[xiǎng] 跟[gēn] 他[tā] 说话[shuō huà] 了[le]。 = Now I don't want to talk to him anymore.
`,
  },
  {
    id: 'gaming-mom', kind: 'dialogue', topics: ['gaming', 'relationships', 'language'], emoji: '👩‍👦',
    title: '妈妈[mā ma] 和[hé] 游戏[yóu xì]', en: 'Mom vs. video games',
    cast: { A: '👩|f', B: '👦|c' },
    lines: `
A: 你[nǐ] 又[yòu] 在[zài] 玩[wán] 游戏[yóu xì]？ 作业[zuò yè] 写[xiě] 完[wán] 了[le] 吗[ma]？ = Gaming again? Is your homework done?
B: 妈[mā|mom]，我[wǒ] 在[zài] 学习[xué xí]！ 这个[zhè ge] 游戏[yóu xì] 是[shì] 中文[Zhōng wén] 的[de]。 = Mom, I'm studying! This game is in Chinese.
A: 你[nǐ] 学[xué|to learn] 到[dào] 了[le] 什么[shén me]？ = So what did you learn?
B: 我[wǒ] 学[xué] 会[huì] 了[le] “快[kuài] 跑[pǎo|to run]” 和[hé] “救命[jiù mìng|help! (save me)]”。 = I learned "run!" and "help!"
A: 很[hěn] 好[hǎo]。 现在[xiàn zài] 快[kuài] 跑[pǎo] 去[qù] 写[xiě] 作业[zuò yè]。 = Very good. Now run and do your homework.
B: ……救命[jiù mìng]。 = …Help.
`,
  },

  // ───────────── MUSIC ─────────────
  {
    id: 'music-ktv', kind: 'dialogue', topics: ['music', 'relationships', 'humor'], emoji: '🎤',
    title: '去[qù] 唱[chàng] K', en: "Let's go to KTV",
    cast: { A: '🥳|f', B: '😬|m' },
    lines: `
A: 周末[zhōu mò] 我们[wǒ men] 去[qù] 唱[chàng] K 吧[ba]！ = Let's go to KTV this weekend!
B: 不[bú] 去[qù]，我[wǒ] 唱歌[chàng gē] 很[hěn] 难听[nán tīng|awful to listen to]。 = Not going. My singing is awful.
A: 没关系[méi guān xi]，KTV 里[lǐ] 没有[méi yǒu] 人[rén] 唱[chàng] 得[de] 好[hǎo]。 = Doesn't matter, nobody at KTV sings well.
B: 真[zhēn] 的[de] 吗[ma]？ = Really?
A: 真[zhēn] 的[de]。 唱[chàng] 得[de] 越[yuè] 难听[nán tīng]，大家[dà jiā] 越[yuè] 开心[kāi xīn|happy]！ = Really. The worse you sing, the happier everyone gets!
B: 那[nà] 我[wǒ] 一定[yí dìng] 是[shì] 最[zuì] 受欢迎[shòu huān yíng|popular] 的[de] 人[rén]！ = Then I'll definitely be the most popular one there!
`,
  },
  {
    id: 'music-guitar', kind: 'story', topics: ['music', 'daily', 'humor'], emoji: '🎸',
    title: '学[xué] 吉他[jí tā]', en: 'Learning guitar',
    lines: `
去年[qù nián]，我[wǒ] 买[mǎi] 了[le] 一[yì] 把[bǎ] 吉他[jí tā]。 = Last year, I bought a guitar.
我[wǒ] 想[xiǎng]：“三[sān] 个[gè] 月[yuè] 以后[yǐ hòu]，我[wǒ] 就[jiù] 是[shì] 明星[míng xīng|star; celebrity] 了[le]！” = I thought: "Three months from now, I'll be a star!"
第一[dì yī] 个[gè] 星期[xīng qī]，我[wǒ] 每天[měi tiān] 练习[liàn xí] 两[liǎng] 个[gè] 小时[xiǎo shí]。 = Week one, I practiced two hours a day.
第二[dì èr|second] 个[gè] 星期[xīng qī]，我[wǒ] 的[de] 手指[shǒu zhǐ|finger] 很[hěn] 疼[téng]。 = Week two, my fingers really hurt.
现在[xiàn zài]，吉他[jí tā] 还[hái] 在[zài] 我[wǒ] 的[de] 房间[fáng jiān] 里[lǐ]，上面[shàng miàn|on top] 都[dōu] 是[shì] 衣服[yī fu]。 = Now the guitar's still in my room — covered in clothes.
`,
  },
  {
    id: 'music-ticket-rush', kind: 'dialogue', topics: ['music', 'shopping', 'tech'], emoji: '🎫',
    title: '抢票[qiǎng piào|to grab tickets]', en: 'The ticket rush',
    cast: { A: '😤|f', B: '⌛|m' },
    lines: `
A: 演唱会[yǎn chàng huì] 的[de] 票[piào] 十[shí] 二[èr] 点[diǎn] 开始[kāi shǐ] 卖[mài]！ = Concert tickets go on sale at 12!
B: 现在[xiàn zài] 几[jǐ] 点[diǎn]？ = What time is it now?
A: 十[shí] 一[yī] 点[diǎn] 五[wǔ] 十[shí] 九[jiǔ]！ 快[kuài] 准备[zhǔn bèi]！ = 11:59! Get ready!
B: 十[shí] 二[èr] 点[diǎn] 了[le]！ 快[kuài] 点[diǎn]！ = It's 12! Click!
A: ……卖[mài] 完[wán] 了[le]。 一[yì] 秒[miǎo|second] 就[jiù] 卖[mài] 完[wán] 了[le]。 = …Sold out. Sold out in one second.
B: 没关系[méi guān xi]，我们[wǒ men] 可以[kě yǐ] 在[zài] 家[jiā] 看[kàn] 直播[zhí bō]。 = No worries, we can watch the livestream at home.
`,
  },

  // ───────────── MOVIES & TV ─────────────
  {
    id: 'movies-80-episodes', kind: 'story', topics: ['movies', 'relationships', 'humor'], emoji: '📺',
    title: '再[zài] 看[kàn] 一[yì] 集[jí|episode]', en: 'One more episode',
    lines: `
我[wǒ] 最近[zuì jìn] 在[zài] 看[kàn] 一[yí] 个[gè] 电视剧[diàn shì jù]，有[yǒu] 八[bā] 十[shí] 集[jí]。 = Lately I'm watching a drama. It has 80 episodes.
男[nán] 主角[zhǔ jué|lead role] 和[hé] 女[nǚ] 主角[zhǔ jué] 第一[dì yī] 集[jí] 就[jiù] 认识[rèn shi] 了[le]。 = The male and female leads met in episode 1.
可是[kě shì] 到[dào] 第[dì|(ordinal prefix)] 七[qī] 十[shí] 集[jí]，他们[tā men] 还[hái] 没有[méi yǒu] 在[zài] 一起[yì qǐ]！ = But by episode 70, they're STILL not together!
因为[yīn wèi] 他们[tā men] 总是[zǒng shì] 误会[wù huì|to misunderstand] 对方[duì fāng|each other]。 = Because they keep misunderstanding each other.
我[wǒ] 很[hěn] 生气[shēng qì]，但是[dàn shì] 我[wǒ] 还是[hái shi] 要[yào] 看[kàn] 完[wán]。 = I'm furious, but I still have to finish it.
`,
  },
  {
    id: 'movies-whatever', kind: 'dialogue', topics: ['movies', 'relationships', 'humor'], emoji: '🍿',
    title: '随便[suí biàn|whatever; up to you]', en: '"Whatever"',
    cast: { A: '🙋‍♂️|m', B: '🙎‍♀️|f' },
    lines: `
A: 我们[wǒ men] 看[kàn] 什么[shén me] 电影[diàn yǐng]？ = What movie should we watch?
B: 随便[suí biàn]。 = Whatever.
A: 那[nà] 看[kàn] 恐怖片[kǒng bù piàn|horror movie] 吧[ba]？ = A horror movie, then?
B: 不[bú] 要[yào]，我[wǒ] 害怕[hài pà]。 = No, I'm scared.
A: 爱情片[ài qíng piàn|romance movie] 呢[ne]？ = How about a romance?
B: 太[tài] 无聊[wú liáo] 了[le]。 = Too boring.
A: 你[nǐ] 不[bú] 是[shì] 说[shuō] “随便[suí biàn]” 吗[ma]？！ = Didn't you say "whatever"?!
`,
  },
  {
    id: 'movies-peppa', kind: 'story', topics: ['movies', 'language', 'humor'], emoji: '🐷',
    title: '看[kàn] 动画[dòng huà] 学[xué] 中文[Zhōng wén]', en: 'Learning Chinese from cartoons',
    lines: `
我[wǒ] 的[de] 朋友[péng you] 说[shuō]，看[kàn] 动画[dòng huà] 可以[kě yǐ] 学[xué] 中文[Zhōng wén]。 = My friend says you can learn Chinese from cartoons.
所以[suǒ yǐ] 我[wǒ] 每天[měi tiān] 看[kàn] 一[yì] 集[jí] 中文[Zhōng wén] 动画[dòng huà]。 = So every day I watch one episode of a Chinese cartoon.
一[yí] 个[gè] 月[yuè] 以后[yǐ hòu]，我[wǒ] 能[néng] 听[tīng] 懂[dǒng] 很[hěn] 多[duō] 了[le]。 = A month later, I can understand a lot.
可是[kě shì] 我[wǒ] 说话[shuō huà] 的[de] 时候[shí hou]，像[xiàng] 一[yì] 只[zhī] 小[xiǎo] 猪[zhū|pig]。 = But when I talk, I sound like a little pig.
因为[yīn wèi] 我[wǒ] 看[kàn] 的[de] 是[shì] 《小猪佩奇[Xiǎo zhū Pèi qí|@Peppa Pig]》。 = Because the cartoon I watch is Peppa Pig.
`,
  },

  // ───────────── SPORTS ─────────────
  {
    id: 'sports-tall-not-good', kind: 'dialogue', topics: ['sports', 'humor'], emoji: '🏀',
    title: '打篮球[dǎ lán qiú]', en: 'Pickup basketball',
    cast: { A: '🧍‍♂️|m', B: '⛹️|m' },
    lines: `
B: 下午[xià wǔ] 去[qù] 打篮球[dǎ lán qiú] 吗[ma]？ 你[nǐ] 打[dǎ] 得[de] 怎么样[zěn me yàng]？ = Basketball this afternoon? How good are you?
A: 我[wǒ]？ 我[wǒ] 一[yì] 米[mǐ] 九[jiǔ]，你[nǐ] 说[shuō] 呢[ne]？ = Me? I'm 1.9 meters tall. What do you think?
B: 哇[wā|wow]，你[nǐ] 一定[yí dìng] 打[dǎ] 得[de] 很[hěn] 好[hǎo]！ = Wow, you must be great!
一[yí] 个[gè] 小时[xiǎo shí] 以后[yǐ hòu]…… = One hour later…
B: 你[nǐ] 一[yí] 个[gè] 球[qiú|ball; shot] 都[dōu] 没[méi] 进[jìn]…… = You didn't sink a single shot…
A: 个子[gè zi] 高[gāo] 不[bù] 等于[děng yú|to equal] 打[dǎ] 得[de] 好[hǎo]。 = Being tall doesn't mean being good.
`,
  },
  {
    id: 'sports-gym-card', kind: 'story', topics: ['sports', 'daily', 'humor'], emoji: '🏋️',
    title: '第一[dì yī] 次[cì] 去[qù] 健身房[jiàn shēn fáng]', en: 'First time at the gym',
    lines: `
新年[xīn nián|New Year] 的[de] 时候[shí hou]，我[wǒ] 说[shuō]：“今年[jīn nián] 我[wǒ] 要[yào] 锻炼[duàn liàn] 身体[shēn tǐ]！” = At New Year I said: "This year I'm getting fit!"
我[wǒ] 花[huā] 了[le] 三[sān] 千[qiān] 块[kuài]，办[bàn|to get (a card, a visa)] 了[le] 一[yì] 张[zhāng] 卡[kǎ|card]。 = I spent 3,000 yuan on a membership card.
第一[dì yī] 天[tiān]，我[wǒ] 跑[pǎo] 了[le] 五[wǔ] 分钟[fēn zhōng]，就[jiù] 很[hěn] 累[lèi] 了[le]。 = Day one: I ran five minutes and was wiped out.
第二[dì èr] 天[tiān]，我[wǒ] 的[de] 腿[tuǐ] 疼[téng] 得[de] 不[bù] 能[néng] 走路[zǒu lù|to walk]。 = Day two: my legs hurt so much I couldn't walk.
现在[xiàn zài] 已经[yǐ jīng] 十[shí] 二[èr] 月[yuè] 了[le]，那[nà] 张[zhāng] 卡[kǎ] 还[hái] 很[hěn] 新[xīn]。 = Now it's December, and that card still looks brand new.
`,
  },
  {
    id: 'sports-pingpong-grandma', kind: 'dialogue', topics: ['sports', 'culture', 'humor'], emoji: '🏓',
    title: '乒乓球[pīng pāng qiú|ping-pong] 高手[gāo shǒu|master; pro]', en: 'The ping-pong master',
    cast: { A: '😎|m', B: '🙂|f' },
    lines: `
A: 你[nǐ] 会[huì] 打[dǎ] 乒乓球[pīng pāng qiú] 吗[ma]？ = Do you play ping-pong?
B: 会[huì] 一点儿[yì diǎn r]。 = A little.
A: 那[nà] 我们[wǒ men] 打[dǎ] 一[yì] 局[jú] 吧[ba]！ 我[wǒ] 很[hěn] 厉害[lì hai] 的[de]。 = Let's play a game, then! I'm really good.
十[shí] 分钟[fēn zhōng] 以后[yǐ hòu]…… = Ten minutes later…
A: 十[shí] 一[yī] 比[bǐ] 零[líng]……你[nǐ] 说[shuō] 你[nǐ] 只[zhǐ] 会[huì] 一点儿[yì diǎn r]？！ = 11 to 0… you said you only play "a little"?!
B: 对[duì] 啊[a]。 我[wǒ] 奶奶[nǎi nai] 打[dǎ] 得[de] 比[bǐ] 我[wǒ] 好[hǎo] 多[duō] 了[le]。 = Yeah. My grandma plays way better than me.
`,
  },

  // ───────────── TECH ─────────────
  {
    id: 'tech-dead-phone', kind: 'story', topics: ['tech', 'daily', 'humor'], emoji: '🔋',
    title: '手机[shǒu jī] 没[méi] 电[diàn] 了[le]', en: 'My phone died',
    lines: `
今天[jīn tiān] 我[wǒ] 的[de] 手机[shǒu jī] 没[méi] 电[diàn] 了[le]。 = Today my phone died.
我[wǒ] 不[bù] 能[néng] 付钱[fù qián|to pay]，不[bù] 能[néng] 坐[zuò] 地铁[dì tiě]，也[yě] 不[bù] 能[néng] 看[kàn] 地图[dì tú]。 = I couldn't pay, couldn't take the subway, couldn't check the map.
在[zài] 中国[Zhōng guó]，没有[méi yǒu] 手机[shǒu jī]，什么[shén me] 都[dōu] 做[zuò] 不[bu] 了[liǎo|(can't) manage to]。 = In China, without a phone you can't do anything.
最后[zuì hòu]，我[wǒ] 走[zǒu] 了[le] 一[yí] 个[gè] 小时[xiǎo shí] 回家[huí jiā]。 = In the end, I walked an hour home.
到[dào] 家[jiā] 以后[yǐ hòu]，我[wǒ] 发现[fā xiàn]……充电器[chōng diàn qì|charger] 也[yě] 坏[huài] 了[le]。 = When I got home, I found… the charger was broken too.
`,
  },
  {
    id: 'tech-ai-homework', kind: 'dialogue', topics: ['tech', 'work', 'humor'], emoji: '🤖',
    title: '谁[shéi] 写[xiě] 的[de] 作业[zuò yè]？', en: 'Who wrote this homework?',
    cast: { A: '🧑‍🎓|m', B: '👩‍🏫|f' },
    lines: `
A: 老师[lǎo shī]，这[zhè] 是[shì] 我[wǒ] 的[de] 作业[zuò yè]。 = Teacher, here's my homework.
B: 写[xiě] 得[de] 非常[fēi cháng] 好[hǎo]。 是[shì] 你[nǐ] 自己[zì jǐ] 写[xiě] 的[de] 吗[ma]？ = Very well written. Did you write it yourself?
A: 当然[dāng rán]！ = Of course!
B: 那[nà] 为什么[wèi shén me] 最后[zuì hòu] 一[yí] 句[jù|sentence (measure)] 是[shì] “希望[xī wàng] 这个[zhè ge] 回答[huí dá] 对[duì] 你[nǐ] 有[yǒu] 帮助[bāng zhù]”？ = Then why is the last line "I hope this answer is helpful to you"?
A: 呃[è|uh…]…… = Uh…
`,
  },
  {
    id: 'tech-scan-to-pay', kind: 'story', topics: ['tech', 'shopping', 'culture'], emoji: '📱',
    title: '扫码[sǎo mǎ] 付钱[fù qián|to pay]', en: 'Scan to pay',
    lines: `
在[zài] 中国[Zhōng guó]，很[hěn] 少[shǎo] 有[yǒu] 人[rén] 用[yòng] 现金[xiàn jīn|cash]。 = In China, hardly anyone uses cash.
买[mǎi] 菜[cài]、 坐[zuò] 车[chē]、 吃[chī] 饭[fàn]，都[dōu] 可以[kě yǐ] 扫码[sǎo mǎ]。 = Groceries, rides, meals — you can scan for all of it.
街上[jiē shang|on the street] 卖[mài] 水果[shuǐ guǒ] 的[de] 爷爷[yé ye] 也[yě] 有[yǒu] 二维码[èr wéi mǎ|QR code]。 = Even the grandpa selling fruit on the street has a QR code.
有[yǒu] 一[yí] 次[cì]，我[wǒ] 给[gěi] 了[le] 他[tā] 一[yì] 百[bǎi] 块[kuài] 现金[xiàn jīn]。 = Once, I handed him 100 yuan in cash.
他[tā] 看[kàn] 了[le] 很[hěn] 久[jiǔ]，问[wèn]：“这个[zhè ge] 怎么[zěn me] 扫[sǎo|to scan; to sweep]？” = He stared at it for a while and asked: "How do I scan this?"
`,
  },

  // ───────────── CULTURE ─────────────
  {
    id: 'culture-red-envelope', kind: 'dialogue', topics: ['culture', 'relationships', 'humor'], emoji: '🧧',
    title: '红包[hóng bāo]', en: 'Red envelopes',
    cast: { A: '👧|c', B: '👵|o', C: '🧔|m' },
    lines: `
A: 奶奶[nǎi nai]，新年[xīn nián] 快乐[kuài lè]！ 祝[zhù] 您[nín] 身体[shēn tǐ] 健康[jiàn kāng]！ = Grandma, Happy New Year! Wishing you good health!
B: 谢谢[xiè xie]！ 来[lái]，这[zhè] 是[shì] 给[gěi] 你[nǐ] 的[de] 红包[hóng bāo]。 = Thank you! Here — this red envelope is for you.
A: 谢谢[xiè xie] 奶奶[nǎi nai]！ = Thanks, Grandma!
C: 奶奶[nǎi nai]，我[wǒ] 也[yě] 祝[zhù] 您[nín] 新年[xīn nián] 快乐[kuài lè]！ = Grandma, Happy New Year from me too!
B: 你[nǐ] 已经[yǐ jīng] 三[sān] 十[shí] 岁[suì] 了[le]，应该[yīng gāi] 你[nǐ] 给[gěi] 我[wǒ] 红包[hóng bāo]。 = You're thirty. YOU should be giving ME a red envelope.
`,
  },
  {
    id: 'culture-mooncake', kind: 'story', topics: ['culture', 'food', 'humor'], emoji: '🥮',
    title: '月饼[yuè bing] 的[de] 秘密[mì mì|secret]', en: 'The mooncake secret',
    lines: `
中秋节[Zhōng qiū jié] 的[de] 时候[shí hou]，中国[Zhōng guó] 人[rén] 吃[chī] 月饼[yuè bing]、 看[kàn] 月亮[yuè liang]。 = At the Mid-Autumn Festival, people eat mooncakes and admire the moon.
月饼[yuè bing] 是[shì] 圆[yuán|round] 的[de]，因为[yīn wèi] 月亮[yuè liang] 也[yě] 是[shì] 圆[yuán] 的[de]。 = Mooncakes are round because the moon is round.
圆[yuán] 的[de] 意思[yì si] 是[shì] “团圆[tuán yuán|reunion]”——一[yì] 家[jiā] 人[rén] 在[zài] 一起[yì qǐ]。 = Round means "reunion" — the family together.
每[měi] 年[nián] 大家[dà jiā] 都[dōu] 送[sòng] 月饼[yuè bing]，可是[kě shì]…… = Every year everyone gives mooncakes as gifts, but…
很[hěn] 多[duō] 人[rén] 不[bù] 喜欢[xǐ huan] 吃[chī]！ 所以[suǒ yǐ] 月饼[yuè bing] 一直[yì zhí] 被[bèi] 送[sòng] 来[lái] 送[sòng] 去[qù]。 = Lots of people don't like eating them! So mooncakes just keep getting re-gifted.
`,
  },
  {
    id: 'culture-red-tea', kind: 'story', topics: ['culture', 'food', 'language'], emoji: '🍵',
    title: '红茶[hóng chá|black tea (lit. red tea)]', en: '"Red" tea',
    lines: `
中国[Zhōng guó] 人[rén] 喝[hē] 茶[chá] 已经[yǐ jīng] 有[yǒu] 几[jǐ] 千[qiān] 年[nián] 了[le]。 = Chinese people have been drinking tea for thousands of years.
有[yǒu] 绿茶[lǜ chá|green tea]、 白茶[bái chá|white tea]、 红茶[hóng chá]…… = There's green tea, white tea, "red" tea…
有[yǒu] 意思[yì si] 的[de] 是[shì]，英语[Yīng yǔ] 的[de] “black tea”，中文[Zhōng wén] 叫[jiào] “红茶[hóng chá]”。 = Interestingly, English "black tea" is "red tea" in Chinese.
因为[yīn wèi] 中国[Zhōng guó] 人[rén] 看[kàn] 的[de] 是[shì] 茶[chá] 水[shuǐ] 的[de] 颜色[yán sè]，不[bú] 是[shì] 茶叶[chá yè|tea leaves] 的[de] 颜色[yán sè]。 = Because Chinese looks at the color of the brewed tea, not the leaves.
`,
  },
  {
    id: 'culture-lucky-numbers', kind: 'story', topics: ['culture', 'language'], emoji: '🔢',
    title: '八[bā] 和[hé] 四[sì]', en: 'Lucky 8, unlucky 4',
    lines: `
很[hěn] 多[duō] 中国[Zhōng guó] 人[rén] 喜欢[xǐ huan] 数字[shù zì|number] 八[bā]。 = Many Chinese people love the number 8.
因为[yīn wèi] “八[bā]” 听[tīng] 起来[qǐ lai] 像[xiàng] “发[fā]”——发财[fā cái|to get rich] 的[de] “发[fā]”。 = Because "bā" sounds like "fā" — as in "get rich."
北京[Běi jīng] 奥运会[Ào yùn huì|Olympic Games] 是[shì] 八[bā] 月[yuè] 八[bā] 号[hào] 晚上[wǎn shang] 八[bā] 点[diǎn] 开始[kāi shǐ] 的[de]。 = The Beijing Olympics opened at 8 PM on August 8th, 2008.
但是[dàn shì] 很[hěn] 多[duō] 人[rén] 不[bù] 喜欢[xǐ huan] “四[sì]”，因为[yīn wèi] 它[tā] 听[tīng] 起来[qǐ lai] 像[xiàng] “死[sǐ|to die; death]”。 = But many dislike "4", because it sounds like "death."
所以[suǒ yǐ] 有些[yǒu xiē|some] 楼[lóu] 没有[méi yǒu] 四[sì] 层[céng]！ = That's why some buildings have no 4th floor!
`,
  },
  {
    id: 'culture-have-you-eaten', kind: 'dialogue', topics: ['culture', 'language', 'daily'], emoji: '🍚',
    title: '吃[chī] 了[le] 吗[ma]？', en: 'Have you eaten?',
    cast: { A: '🧑|m', B: '👵|o' },
    lines: `
A: 王[Wáng|@Wang] 阿姨[ā yí]，吃[chī] 了[le] 吗[ma]？ = Auntie Wang, have you eaten?
B: 吃[chī] 了[le]，吃[chī] 了[le]！ 你[nǐ] 呢[ne]？ = I have, I have! And you?
在[zài] 中国[Zhōng guó]，“吃[chī] 了[le] 吗[ma]？” 常常[cháng cháng|often] 就[jiù] 是[shì] “你[nǐ] 好[hǎo]” 的[de] 意思[yì si]。 = In China, "Have you eaten?" often just means "hi."
所以[suǒ yǐ] 别[bié] 回答[huí dá]：“没有[méi yǒu]，你[nǐ] 请[qǐng] 我[wǒ] 吃[chī] 吗[ma]？” = So don't answer: "No — are you buying?"
……除非[chú fēi|unless] 你[nǐ] 真[zhēn] 的[de] 很[hěn] 饿[è]。 = …unless you're really hungry.
`,
  },

  // ───────────── ANIMALS ─────────────
  {
    id: 'animals-panda-day', kind: 'story', topics: ['animals', 'science', 'travel'], emoji: '🐼',
    title: '熊猫[xióng māo] 的[de] 一[yì] 天[tiān|day]', en: 'A day in the life of a panda',
    lines: `
熊猫[xióng māo] 每天[měi tiān] 要[yào] 花[huā] 十[shí] 几[jǐ] 个[gè] 小时[xiǎo shí] 吃[chī] 竹子[zhú zi]。 = Pandas spend 10+ hours a day eating bamboo.
剩下[shèng xià|remaining] 的[de] 时间[shí jiān]，它们[tā men|they (animals)] 差不多[chà bu duō] 都[dōu] 在[zài] 睡觉[shuì jiào]。 = The rest of the time, they're mostly asleep.
熊猫[xióng māo] 宝宝[bǎo bao|baby] 刚[gāng|just] 出生[chū shēng|to be born] 的[de] 时候[shí hou]，只[zhǐ] 有[yǒu] 一[yì] 百[bǎi] 克[kè|gram] 左右[zuǒ yòu|about; around]。 = A newborn panda weighs only about 100 grams.
比[bǐ] 一[yí] 个[gè] 苹果[píng guǒ] 还[hái] 小[xiǎo]！ = Smaller than an apple!
在[zài] 成都[Chéng dū|@Chengdu]，你[nǐ] 可以[kě yǐ] 去[qù] 看[kàn] 熊猫[xióng māo]——它们[tā men] 吃[chī] 竹子[zhú zi]，你[nǐ] 吃[chī] 火锅[huǒ guō]。 = In Chengdu you can visit pandas — they eat bamboo, you eat hotpot.
`,
  },
  {
    id: 'animals-cat-boss', kind: 'story', topics: ['animals', 'humor', 'daily'], emoji: '🐱',
    title: '我[wǒ] 家[jiā] 的[de] 老板[lǎo bǎn]', en: 'The boss of my home',
    lines: `
我[wǒ] 家[jiā] 有[yǒu] 一[yì] 只[zhī] 猫[māo]，它[tā] 叫[jiào] “老板[lǎo bǎn]”。 = I have a cat. Its name is "Boss."
早上[zǎo shang] 五[wǔ] 点[diǎn]，老板[lǎo bǎn] 叫[jiào] 我[wǒ] 起床[qǐ chuáng]。 = At 5 AM, Boss wakes me up.
我[wǒ] 工作[gōng zuò] 的[de] 时候[shí hou]，老板[lǎo bǎn] 坐[zuò] 在[zài] 我[wǒ] 的[de] 电脑[diàn nǎo] 上[shàng]。 = When I work, Boss sits on my laptop.
我[wǒ] 给[gěi] 老板[lǎo bǎn] 买[mǎi] 了[le] 一[yì] 张[zhāng] 很[hěn] 贵[guì] 的[de] 床[chuáng]。 = I bought Boss a very expensive bed.
可是[kě shì] 老板[lǎo bǎn] 只[zhǐ] 喜欢[xǐ huan] 那个[nà ge] 纸[zhǐ] 箱子[xiāng zi|box]。 = But Boss only likes that cardboard box.
`,
  },
  {
    id: 'animals-dog-walk', kind: 'dialogue', topics: ['animals', 'sports', 'humor'], emoji: '🐕',
    title: '遛狗[liù gǒu|to walk the dog]', en: 'Walking the dog',
    cast: { A: '🧑|f', B: '🏃|m' },
    lines: `
A: 你[nǐ] 每天[měi tiān] 都[dōu] 跑步[pǎo bù] 吗[ma]？ 身体[shēn tǐ] 真[zhēn] 好[hǎo]！ = You run every day? You're so fit!
B: 不[bú] 是[shì] 我[wǒ] 想[xiǎng] 跑[pǎo]…… = It's not that I want to run…
A: 那[nà] 是[shì] 为什么[wèi shén me]？ = Then why?
B: 是[shì] 我[wǒ] 的[de] 狗[gǒu] 想[xiǎng] 跑[pǎo]。 它[tā] 一[yí] 看见[kàn jiàn] 猫[māo] 就[jiù] 跑[pǎo]！ = My dog wants to run. The moment it sees a cat, it bolts!
A: 那[nà] 你[nǐ] 为什么[wèi shén me] 不[bú] 放[fàng] 手[shǒu|hand]？ = Then why not let go?
B: 上次[shàng cì] 我[wǒ] 放[fàng] 手[shǒu] 了[le]，找[zhǎo] 了[le] 它[tā] 三[sān] 个[gè] 小时[xiǎo shí]。 = Last time I let go, I spent three hours finding it.
`,
  },

  // ───────────── SCIENCE ─────────────
  {
    id: 'science-16-sunrises', kind: 'story', topics: ['science', 'tech'], emoji: '🚀',
    title: '我[wǒ] 想[xiǎng] 去[qù] 太空[tài kōng]', en: 'I want to go to space',
    lines: `
小时候[xiǎo shí hou|as a kid]，我[wǒ] 想[xiǎng] 当[dāng|to be; to become] 宇航员[yǔ háng yuán|astronaut]。 = As a kid, I wanted to be an astronaut.
在[zài] 空间站[kōng jiān zhàn|space station] 上[shàng]，一[yì] 天[tiān] 可以[kě yǐ] 看[kàn] 到[dào] 十[shí] 六[liù] 次[cì] 日出[rì chū|sunrise]。 = On a space station, you can see 16 sunrises a day.
因为[yīn wèi] 空间站[kōng jiān zhàn] 九[jiǔ] 十[shí] 分钟[fēn zhōng] 左右[zuǒ yòu] 就[jiù] 绕[rào|to circle] 地球[dì qiú] 一[yì] 圈[quān|lap; circle]。 = Because the station circles the Earth about every 90 minutes.
中国[Zhōng guó] 的[de] 空间站[kōng jiān zhàn] 叫[jiào] “天宫[Tiān gōng|@Tiangong (Heavenly Palace)]”。 = China's space station is called "Tiangong."
现在[xiàn zài] 我[wǒ] 不[bù] 想[xiǎng] 当[dāng] 宇航员[yǔ háng yuán] 了[le]——我[wǒ] 怕[pà|to fear] 坐[zuò] 飞机[fēi jī]。 = Now I don't want to be an astronaut anymore — I'm scared of flying.
`,
  },
  {
    id: 'science-octopus', kind: 'story', topics: ['science', 'animals', 'humor'], emoji: '🐙',
    title: '章鱼[zhāng yú|octopus] 很[hěn] 聪明[cōng ming]', en: 'Octopuses are smart',
    lines: `
章鱼[zhāng yú] 有[yǒu] 三[sān] 个[gè] 心脏[xīn zàng|heart (organ)]。 = An octopus has three hearts.
它[tā] 的[de] 血[xuè|blood] 是[shì] 蓝色[lán sè|blue] 的[de]。 = Its blood is blue.
章鱼[zhāng yú] 非常[fēi cháng] 聪明[cōng ming]，会[huì] 自己[zì jǐ] 打开[dǎ kāi] 瓶子[píng zi]。 = Octopuses are very smart — they can open jars by themselves.
有的[yǒu de|some] 章鱼[zhāng yú] 还[hái] 会[huì] 从[cóng] 鱼缸[yú gāng|fish tank] 里[lǐ] 跑[pǎo] 出去[chū qu|to go out]。 = Some octopuses even escape from their tanks.
我[wǒ] 觉得[jué de] 章鱼[zhāng yú] 比[bǐ] 我[wǒ] 聪明[cōng ming]——我[wǒ] 常常[cháng cháng] 打[dǎ] 不[bu] 开[kāi] 瓶子[píng zi]。 = I think octopuses are smarter than me — I often can't open jars.
`,
  },

  // ───────────── WORK ─────────────
  {
    id: 'work-interview', kind: 'dialogue', topics: ['work', 'humor'], emoji: '💼',
    title: '面试[miàn shì]', en: 'The job interview',
    cast: { A: '🧑‍💼|f', B: '😅|m' },
    lines: `
A: 你[nǐ] 有[yǒu] 什么[shén me] 缺点[quē diǎn|weakness; flaw]？ = What's your weakness?
B: 我[wǒ] 太[tài] 认真[rèn zhēn] 了[le]。 = I'm too conscientious.
A: 这[zhè] 不[bú] 是[shì] 缺点[quē diǎn]。 = That's not a weakness.
B: 好[hǎo] 吧[ba]，那[nà] 我[wǒ] 不[bú] 太[tài] 认真[rèn zhēn]。 = Fine. Then I'm not very conscientious.
A: ……你[nǐ] 还[hái] 有[yǒu] 别[bié] 的[de] 优点[yōu diǎn|strength; merit] 吗[ma]？ = …Do you have any other strengths?
B: 有[yǒu]！ 我[wǒ] 很[hěn] 会[huì] 回答[huí dá] 问题[wèn tí]。 = Yes! I'm great at answering questions.
`,
  },
  {
    id: 'work-overtime', kind: 'story', topics: ['work', 'daily'], emoji: '🏢',
    title: '加班[jiā bān]', en: 'Overtime',
    lines: `
下午[xià wǔ] 五[wǔ] 点[diǎn] 五[wǔ] 十[shí] 九[jiǔ]，我[wǒ] 准备[zhǔn bèi] 下班[xià bān]。 = 5:59 PM. I'm getting ready to leave.
老板[lǎo bǎn] 走[zǒu] 过来[guò lai|to come over]，笑[xiào] 着[zhe] 说[shuō]：“你[nǐ] 有[yǒu] 时间[shí jiān] 吗[ma]？” = The boss walks over and says with a smile: "Got a minute?"
我[wǒ] 知道[zhī dào]，这[zhè] 不[bú] 是[shì] 一[yí] 个[gè] 问题[wèn tí]。 = I know this isn't really a question.
晚上[wǎn shang] 十[shí] 点[diǎn]，我[wǒ] 还[hái] 在[zài] 办公室[bàn gōng shì]。 = 10 PM. I'm still at the office.
所以[suǒ yǐ] 我们[wǒ men] 叫[jiào] 自己[zì jǐ] “打工人[dǎ gōng rén|wage worker (slang)]”。 = That's why we call ourselves "dagongren" — wage slaves.
`,
  },
  {
    id: 'work-first-paycheck', kind: 'story', topics: ['work', 'relationships', 'shopping'], emoji: '💰',
    title: '第一[dì yī] 次[cì] 发[fā] 工资[gōng zī]', en: 'First paycheck',
    lines: `
今天[jīn tiān] 我[wǒ] 第一[dì yī] 次[cì] 发[fā] 工资[gōng zī]！ = Today I got my very first paycheck!
我[wǒ] 给[gěi] 爸爸[bà ba] 买[mǎi] 了[le] 一[yì] 瓶[píng] 好[hǎo] 酒[jiǔ|alcohol; liquor]，给[gěi] 妈妈[mā ma] 买[mǎi] 了[le] 一[yí] 件[jiàn] 新[xīn] 衣服[yī fu]。 = I bought Dad a bottle of good liquor and Mom a new outfit.
然后[rán hòu]，我[wǒ] 看[kàn] 了[le] 看[kan] 我[wǒ] 的[de] 钱包[qián bāo|wallet]…… = Then I looked at my wallet…
还[hái] 有[yǒu] 一[yì] 百[bǎi] 块[kuài]，要[yào] 用[yòng] 三[sān] 十[shí] 天[tiān]。 = 100 yuan left — and it has to last 30 days.
妈妈[mā ma] 说[shuō]：“来[lái]，回家[huí jiā] 吃[chī] 饭[fàn] 吧[ba]。” = Mom said: "Come home for dinner."
`,
  },

  // ───────────── RELATIONSHIPS ─────────────
  {
    id: 'rel-first-date', kind: 'dialogue', topics: ['relationships', 'food', 'humor'], emoji: '💘',
    title: '第一[dì yī] 次[cì] 约会[yuē huì]', en: 'First date',
    cast: { A: '😏|f', B: '😰|m' },
    lines: `
A: 你[nǐ] 喜欢[xǐ huan] 吃[chī] 什么[shén me]？ = What do you like to eat?
B: 我[wǒ] 什么[shén me] 都[dōu] 喜欢[xǐ huan]。 = I like everything.
A: 太[tài] 好[hǎo] 了[le]，那[nà] 我们[wǒ men] 吃[chī] 臭豆腐[chòu dòu fu|stinky tofu] 吧[ba]！ = Great, let's have stinky tofu!
B: 呃[è]……除了[chú le] 臭豆腐[chòu dòu fu]。 = Uh… except stinky tofu.
A: 那[nà] 吃[chī] 榴莲[liú lián|durian] 呢[ne]？ = Durian, then?
B: 我[wǒ] 觉得[jué de] 你[nǐ] 在[zài] 考[kǎo|to test] 我[wǒ]。 = I feel like you're testing me.
`,
  },
  {
    id: 'rel-birthday-surprise', kind: 'story', topics: ['relationships', 'food', 'work'], emoji: '🎂',
    title: '生日[shēng rì] 惊喜[jīng xǐ|surprise]', en: 'Birthday surprise',
    lines: `
今天[jīn tiān] 是[shì] 我[wǒ] 的[de] 生日[shēng rì]，可是[kě shì] 好像[hǎo xiàng|seemingly] 没有[méi yǒu] 人[rén] 记得[jì de]。 = Today's my birthday, but nobody seems to remember.
同事[tóng shì] 们[men|(plural suffix)] 都[dōu] 很[hěn] 忙[máng]，我[wǒ] 的[de] 室友[shì yǒu] 也[yě] 不[bú] 在[zài] 家[jiā]。 = My coworkers are all busy, and my roommate isn't home.
晚上[wǎn shang]，我[wǒ] 一[yí] 个[gè] 人[rén] 回[huí] 到[dào] 家[jiā]，打开[dǎ kāi] 灯[dēng]…… = In the evening I got home alone and switched on the light…
“生日[shēng rì] 快乐[kuài lè]！！” 大家[dà jiā] 都[dōu] 在[zài]！ = "Happy birthday!!" Everyone was there!
桌子[zhuō zi] 上[shàng] 有[yǒu] 一[yí] 个[gè] 很[hěn] 大[dà] 的[de] 蛋糕[dàn gāo]。 我[wǒ] 哭[kū] 了[le]。 = There was a huge cake on the table. I cried.
`,
  },
  {
    id: 'rel-whose-socks', kind: 'dialogue', topics: ['relationships', 'daily', 'humor'], emoji: '🧦',
    title: '这[zhè] 是[shì] 谁[shéi] 的[de] 袜子[wà zi|socks]？', en: 'Whose socks are these?',
    cast: { A: '😠|f', B: '😇|m' },
    lines: `
A: 这[zhè] 是[shì] 谁[shéi] 的[de] 袜子[wà zi]？ 已经[yǐ jīng] 在[zài] 这儿[zhè r] 三[sān] 天[tiān] 了[le]。 = Whose socks are these? They've been here three days.
B: 不[bú] 是[shì] 我[wǒ] 的[de]。 = Not mine.
A: 家[jiā] 里[lǐ] 只[zhǐ] 有[yǒu] 我们[wǒ men] 两[liǎng] 个[gè] 人[rén]。 = There are only two of us living here.
B: 那[nà]……可能[kě néng] 是[shì] 猫[māo] 的[de]？ = Then… maybe they're the cat's?
A: 我们[wǒ men] 没有[méi yǒu] 猫[māo]！ = We don't HAVE a cat!
B: 那[nà] 我们[wǒ men] 应该[yīng gāi] 养[yǎng|to raise (a pet)] 一[yì] 只[zhī]。 = Then we should get one.
`,
  },
  {
    id: 'rel-grandma-video-call', kind: 'dialogue', topics: ['relationships', 'tech', 'humor'], emoji: '👵',
    title: '奶奶[nǎi nai] 的[de] 视频[shì pín] 电话[diàn huà|phone call]', en: "Grandma's video call",
    cast: { A: '👵|o', B: '🧑|m' },
    lines: `
A: 喂[wéi|hello? (on the phone)]？ 喂[wéi]？ 你[nǐ] 能[néng] 听见[tīng jiàn|to hear] 吗[ma]？ = Hello? Hello? Can you hear me?
B: 奶奶[nǎi nai]，我[wǒ] 能[néng] 听见[tīng jiàn]，可是[kě shì] 看[kàn] 不[bu] 见[jiàn] 您[nín]。 = Grandma, I can hear you, but I can't see you.
A: 我[wǒ] 看见[kàn jiàn] 你[nǐ] 了[le]！ 你[nǐ] 怎么[zěn me] 这么[zhè me|so; this] 瘦[shòu]？ = I see you! Why are you so thin?
B: 奶奶[nǎi nai]，您[nín] 看[kàn] 的[de] 是[shì] 您[nín] 自己[zì jǐ]。 = Grandma, you're looking at yourself.
A: 哦[ò|oh]……那[nà] 我[wǒ] 怎么[zěn me] 这么[zhè me] 年轻[nián qīng]？ = Oh… then why do I look so young?
B: 那[nà] 是[shì] 美颜[měi yán|beauty filter]。 = That's the beauty filter.
`,
  },

  // ───────────── HUMOR & LANGUAGE ─────────────
  {
    id: 'humor-ride-mom', kind: 'story', topics: ['humor', 'language'], emoji: '🐴',
    title: '妈[mā|mom] 麻[má|numb; hemp] 马[mǎ] 骂[mà|to scold]', en: 'Mā, má, mǎ, mà',
    lines: `
学[xué] 中文[Zhōng wén] 的[de] 第一[dì yī] 天[tiān]，老师[lǎo shī] 教[jiāo] 了[le] 我们[wǒ men] 四[sì] 个[gè] 声调[shēng diào]。 = On my first day of Chinese, the teacher taught us the four tones.
妈[mā]、 麻[má]、 马[mǎ]、 骂[mà]……听[tīng] 起来[qǐ lai] 差不多[chà bu duō]，意思[yì si] 完全[wán quán|completely] 不[bù] 一样[yí yàng]。 = Mā, má, mǎ, mà… they sound almost the same, but mean totally different things.
有[yǒu] 一[yì] 天[tiān]，我[wǒ] 想[xiǎng] 说[shuō]：“我[wǒ] 想[xiǎng] 骑[qí] 马[mǎ]。” = One day, I wanted to say: "I want to ride a horse."
可是[kě shì] 我[wǒ] 说[shuō] 成[chéng|to become; into] 了[le]：“我[wǒ] 想[xiǎng] 骑[qí] 妈[mā]。” = But it came out as: "I want to ride Mom."
我[wǒ] 的[de] 中国[Zhōng guó] 朋友[péng you] 笑[xiào] 了[le] 十[shí] 分钟[fēn zhōng]。 = My Chinese friend laughed for ten minutes.
`,
  },
  {
    id: 'humor-im-full', kind: 'dialogue', topics: ['humor', 'food', 'culture'], emoji: '😋',
    title: '我[wǒ] 吃[chī] 饱[bǎo] 了[le]', en: "I'm full",
    cast: { A: '👩‍🦳|o', B: '🙂|m' },
    lines: `
A: 再[zài] 吃[chī] 一点儿[yì diǎn r] 吧[ba]！ = Have a little more!
B: 不[bù] 了[le]，阿姨[ā yí]，我[wǒ] 吃[chī] 饱[bǎo] 了[le]。 = No thanks, Auntie, I'm full.
A: 你[nǐ] 太[tài] 瘦[shòu] 了[le]，多[duō] 吃[chī] 点儿[diǎn r|a bit]！ = You're too thin, eat more!
B: 我[wǒ] 真[zhēn] 的[de] 吃[chī] 不[bu] 下[xià] 了[le]…… = I really can't eat another bite…
A: 好[hǎo]，那[nà] 喝[hē] 碗[wǎn] 汤[tāng|soup] 吧[ba]。 汤[tāng] 不[bú] 算[suàn|to count as] 饭[fàn]！ = Fine, then have a bowl of soup. Soup doesn't count as food!
`,
  },
  {
    id: 'humor-pear-clock', kind: 'story', topics: ['humor', 'culture', 'language'], emoji: '🍐',
    title: '别[bié] 送[sòng] 钟[zhōng|clock]', en: "Don't gift a clock",
    lines: `
在[zài] 中国[Zhōng guó]，朋友[péng you] 之间[zhī jiān|between] 最[zuì] 好[hǎo] 不[bú] 要[yào] 分[fēn|to split] 一[yí] 个[gè] 梨[lí|pear] 吃[chī]。 = In China, friends had better not split a pear.
因为[yīn wèi] “分[fēn] 梨[lí]” 听[tīng] 起来[qǐ lai] 像[xiàng] “分离[fēn lí|to separate]”。 = Because "split pear" sounds like "separate."
也[yě] 别[bié] 送[sòng] 朋友[péng you] 钟[zhōng]。 “送[sòng] 钟[zhōng]” 听[tīng] 起来[qǐ lai] 像[xiàng] “送终[sòng zhōng|to see someone off at death]”。 = Also never gift a clock — "give a clock" sounds like "attend someone's deathbed."
那[nà] 送[sòng] 什么[shén me] 好[hǎo] 呢[ne]？ = So what makes a good gift?
红包[hóng bāo] 永远[yǒng yuǎn|forever; always] 不[bú] 会[huì] 错[cuò]。 = A red envelope is never wrong.
`,
  },
  {
    id: 'lang-two-years', kind: 'dialogue', topics: ['language', 'humor'], emoji: '📚',
    title: '中文[Zhōng wén] 难[nán] 吗[ma]？', en: 'Is Chinese hard?',
    cast: { A: '🧑|f', B: '🤓|m' },
    lines: `
A: 你[nǐ] 学[xué] 中文[Zhōng wén] 多[duō] 久[jiǔ] 了[le]？ = How long have you been learning Chinese?
B: 两[liǎng] 年[nián] 了[le]。 = Two years.
A: 难[nán] 不[bu] 难[nán]？ = Is it hard?
B: 说话[shuō huà] 不[bú] 太[tài] 难[nán]，汉字[Hàn zì] 有点儿[yǒu diǎn r] 难[nán]，声调[shēng diào]……非常[fēi cháng] 非常[fēi cháng] 难[nán]。 = Speaking's not too hard, characters are a bit hard, tones… are very, very hard.
A: 可是[kě shì] 你[nǐ] 说[shuō] 得[de] 很[hěn] 好[hǎo] 啊[a]！ = But you speak really well!
B: 谢谢[xiè xie]。 这[zhè] 句[jù] 话[huà|words; speech] 我[wǒ] 练习[liàn xí] 了[le] 两[liǎng] 年[nián]。 = Thanks. I've practiced that line for two years.
`,
  },
  {
    id: 'lang-carefully-slide', kind: 'story', topics: ['language', 'travel', 'humor'], emoji: '🪧',
    title: '小心[xiǎo xīn] 地[dì|floor; ground] 滑[huá|slippery; to slide]', en: 'Caution: wet floor',
    lines: `
在[zài] 中国[Zhōng guó] 的[de] 洗手间[xǐ shǒu jiān] 里[lǐ]，我[wǒ] 看[kàn] 到[dào] 一[yí] 个[gè] 牌子[pái zi|sign]。 = In a restroom in China, I saw a sign.
上面[shàng miàn] 写[xiě] 着[zhe]：“小心[xiǎo xīn] 地[dì] 滑[huá]。” = It said: "小心地滑" — careful, the floor is slippery.
英语[Yīng yǔ] 翻译[fān yì|translation] 是[shì]：“Carefully slide.” = The English translation said: "Carefully slide."
因为[yīn wèi] “地[dì]” 也[yě] 可以[kě yǐ] 读[dú] 成[chéng] “de”，意思[yì si] 像[xiàng] 英语[Yīng yǔ] 的[de] “-ly”！ = Because "地" can also be read "de" — like English "-ly"!
所以[suǒ yǐ] 我[wǒ] 就[jiù]……小心[xiǎo xīn] 地[de] 滑[huá] 了[le] 一下[yí xià]。 = So I… carefully slid.
`,
  },

  // ───────────── SHOPPING ─────────────
  {
    id: 'shop-haggle', kind: 'dialogue', topics: ['shopping', 'travel', 'humor'], emoji: '🛍️',
    title: '讲价[jiǎng jià|to haggle]', en: 'Haggling',
    cast: { A: '🧑|f', B: '🧔|m' },
    lines: `
A: 老板[lǎo bǎn]，这个[zhè ge] 包[bāo] 多少[duō shao] 钱[qián]？ = Boss, how much is this bag?
B: 三[sān] 百[bǎi]。 = 300.
A: 太[tài] 贵[guì] 了[le]！ 一[yì] 百[bǎi] 行[xíng] 不[bu] 行[xíng]？ = Way too expensive! How about 100?
B: 一[yì] 百[bǎi]？ 不[bù] 行[xíng]，两[liǎng] 百[bǎi]。 = 100? No way. 200.
A: 那[nà] 我[wǒ] 不[bú] 要[yào] 了[le]。 再见[zài jiàn]！ = Then I don't want it. Bye!
B: 好[hǎo] 好[hǎo] 好[hǎo]，一[yì] 百[bǎi] 就[jiù] 一[yì] 百[bǎi]！ = Okay, okay, okay — 100 it is!
`,
  },
  {
    id: 'shop-double-11', kind: 'story', topics: ['shopping', 'tech', 'culture'], emoji: '🛒',
    title: '双十一[Shuāng shí yī|Double 11 (Nov 11)]', en: 'Double 11',
    lines: `
十[shí] 一[yī] 月[yuè] 十[shí] 一[yī] 号[hào]，是[shì] 中国[Zhōng guó] 最[zuì] 大[dà] 的[de] 网购[wǎng gòu] 节[jié|festival]。 = November 11th is China's biggest online shopping festival.
以前[yǐ qián] 它[tā] 叫[jiào] “光棍节[Guāng gùn jié|Singles' Day]”，是[shì] 单身[dān shēn|single] 的[de] 人[rén] 的[de] 节日[jié rì]。 = It used to be "Singles' Day," a holiday for single people.
因为[yīn wèi] “11.11” 有[yǒu] 四[sì] 个[gè] “1”，看[kàn] 起来[qǐ lai] 很[hěn] 孤单[gū dān|lonely]。 = Because "11.11" has four 1s — it looks lonely.
现在[xiàn zài]，大家[dà jiā] 都[dōu] 在[zài] 这[zhè] 天[tiān] 买[mǎi] 东西[dōng xi]。 = Now everyone goes shopping that day.
我[wǒ] 买[mǎi] 了[le] 很[hěn] 多[duō] 打折[dǎ zhé] 的[de] 东西[dōng xi]……都[dōu] 是[shì] 我[wǒ] 不[bù] 需要[xū yào] 的[de]。 = I bought tons of discounted stuff… all things I don't need.
`,
  },
  {
    id: 'shop-size-xl', kind: 'dialogue', topics: ['shopping', 'humor'], emoji: '👕',
    title: '大[dà] 一[yí] 号[hào]', en: 'One size up',
    cast: { A: '🙂|m', B: '💁|f' },
    lines: `
A: 这[zhè] 件[jiàn] 衣服[yī fu] 有[yǒu] 大[dà] 一点儿[yì diǎn r] 的[de] 吗[ma]？ = Do you have this shirt a bit bigger?
B: 您[nín] 平时[píng shí|usually] 穿[chuān] 多[duō] 大[dà] 的[de]？ = What size do you usually wear?
A: 我[wǒ] 平时[píng shí] 穿[chuān] M。 = I usually wear M.
B: 这[zhè] 是[shì] 中国[Zhōng guó] 的[de] 号[hào]，您[nín] 应该[yīng gāi] 穿[chuān] XL。 = These are Chinese sizes — you'd wear XL.
A: XL？！ 我[wǒ] 不[bú] 胖[pàng]！ = XL?! I'm not fat!
B: 您[nín] 不[bú] 胖[pàng]，是[shì] 我们[wǒ men] 的[de] 衣服[yī fu] 小[xiǎo]。 = You're not fat — our clothes are small.
`,
  },

  // ───────────── DAILY LIFE ─────────────
  {
    id: 'daily-thought-monday', kind: 'story', topics: ['daily', 'work', 'humor'], emoji: '⏰',
    title: '我[wǒ] 以为[yǐ wéi] 是[shì] 星期[xīng qī] 一[yī]', en: 'I thought it was Monday',
    lines: `
早上[zǎo shang]，闹钟[nào zhōng|alarm clock] 响[xiǎng|to ring] 了[le]。 我[wǒ] 想[xiǎng]：“再[zài] 睡[shuì] 五[wǔ] 分钟[fēn zhōng]。” = Morning. The alarm goes off. I think: "Five more minutes."
我[wǒ] 再[zài] 睁开[zhēng kāi|to open (eyes)] 眼睛[yǎn jing] 的[de] 时候[shí hou]，已经[yǐ jīng] 八[bā] 点[diǎn] 半[bàn] 了[le]！ = When I open my eyes again, it's already 8:30!
我[wǒ] 没有[méi yǒu] 吃[chī] 早饭[zǎo fàn]，也[yě] 没有[méi yǒu] 刷牙[shuā yá]，跑[pǎo] 到[dào] 了[le] 公司[gōng sī]。 = No breakfast, no brushing my teeth — I sprinted to the office.
公司[gōng sī] 的[de] 门[mén] 没有[méi yǒu] 开[kāi]，一[yí] 个[gè] 人[rén] 都[dōu] 没有[méi yǒu]。 = The office door was locked. Not a soul there.
我[wǒ] 才[cái] 想[xiǎng] 起来[qǐ lai]——今天[jīn tiān] 是[shì] 星期[xīng qī] 六[liù]。 = Only then did I remember — today is Saturday.
`,
  },
  {
    id: 'daily-rain-umbrella', kind: 'dialogue', topics: ['daily', 'relationships'], emoji: '☔',
    title: '下雨[xià yǔ] 了[le]', en: "It's raining",
    cast: { A: '🙋‍♀️|f', B: '🙋‍♂️|m' },
    lines: `
A: 下雨[xià yǔ] 了[le]！ 你[nǐ] 带[dài] 伞[sǎn] 了[le] 吗[ma]？ = It's raining! Did you bring an umbrella?
B: 没有[méi yǒu]。 天气[tiān qì] 预报[yù bào|forecast] 说[shuō] 今天[jīn tiān] 是[shì] 晴天[qíng tiān|sunny day]。 = No. The forecast said it'd be sunny today.
A: 我[wǒ] 也[yě] 没[méi] 带[dài]。 怎么办[zěn me bàn]？ = I didn't bring one either. What now?
B: 等[děng] 一会儿[yí huì r] 吧[ba]，雨[yǔ|rain] 应该[yīng gāi] 很[hěn] 快[kuài] 就[jiù] 停[tíng|to stop] 了[le]。 = Let's wait a bit. The rain should stop soon.
两[liǎng] 个[gè] 小时[xiǎo shí] 以后[yǐ hòu]…… = Two hours later…
A: 我们[wǒ men] 跑[pǎo] 回去[huí qu|to go back] 吧[ba]。 = Let's just run back.
`,
  },
  {
    id: 'daily-lost-keys', kind: 'story', topics: ['daily', 'humor', 'relationships'], emoji: '🔑',
    title: '钥匙[yào shi|key] 在[zài] 哪儿[nǎ r]？', en: 'Where are my keys?',
    lines: `
我[wǒ] 要[yào] 出门[chū mén|to go out] 了[le]，可是[kě shì] 找[zhǎo] 不[bu] 到[dào] 钥匙[yào shi]。 = I'm about to head out, but I can't find my keys.
桌子[zhuō zi] 上[shàng] 没有[méi yǒu]，包[bāo] 里[lǐ] 也[yě] 没有[méi yǒu]。 = Not on the table. Not in my bag.
我[wǒ] 找[zhǎo] 了[le] 二[èr] 十[shí] 分钟[fēn zhōng]，越[yuè] 找[zhǎo] 越[yuè] 着急[zháo jí]。 = I searched for twenty minutes, getting more and more frantic.
我[wǒ] 的[de] 室友[shì yǒu] 从[cóng] 房间[fáng jiān] 出来[chū lai|to come out]，看[kàn] 了[le] 我[wǒ] 一[yì] 眼[yǎn|a glance (measure)]。 = My roommate came out of their room and glanced at me.
“你[nǐ] 手[shǒu] 里[lǐ] 拿[ná] 的[de] 是[shì] 什么[shén me]？” = "What's that in your hand?"
`,
  },
  {
    id: 'daily-weekend-plans', kind: 'dialogue', topics: ['daily', 'sports', 'humor'], emoji: '🛋️',
    title: '周末[zhōu mò] 计划[jì huà|plan]', en: 'Weekend plans',
    cast: { A: '🧑|f', B: '😌|m' },
    lines: `
A: 这个[zhè ge] 周末[zhōu mò] 你[nǐ] 打算[dǎ suan] 做[zuò] 什么[shén me]？ = What are you planning this weekend?
B: 我[wǒ] 打算[dǎ suan] 去[qù] 爬山[pá shān]、 游泳[yóu yǒng]，还[hái] 要[yào] 学习[xué xí] 中文[Zhōng wén]。 = I plan to go hiking, swimming, and study Chinese.
A: 哇[wā]，你[nǐ] 的[de] 周末[zhōu mò] 好[hǎo] 忙[máng] 啊[a]！ = Wow, your weekend is packed!
B: 这[zhè] 只[zhǐ] 是[shì] 计划[jì huà]。 = That's just the plan.
A: 那[nà] 上[shàng] 个[gè] 周末[zhōu mò] 你[nǐ] 做[zuò] 了[le] 什么[shén me]？ = So what did you do last weekend?
B: 在[zài] 床[chuáng] 上[shàng] 看[kàn] 了[le] 两[liǎng] 天[tiān] 手机[shǒu jī]。 = Scrolled my phone in bed for two days.
`,
  },
];
