// Serialized micro-drama. Episodes unlock in order as you scroll (one per session-ish),
// each ending on a hook so the next one feels earned.
const SERIES = { series: 'panda-roommate', seriesTitle: '我[wǒ] 的[de] 室友[shì yǒu] 是[shì] 熊猫[xióng māo]', seriesEn: 'My Roommate Is a Panda', kind: 'series' };
const cast = { N: '🙂|f', P: '🐼|m', D: '👨‍⚕️|m' };

export default [
  {
    ...SERIES, id: 'panda-ep1', ep: 1, topics: ['animals', 'humor', 'daily'], emoji: '🐼', cast,
    title: '新[xīn] 室友[shì yǒu]', en: 'The new roommate',
    lines: `
我[wǒ] 在[zài] 网上[wǎng shàng] 找[zhǎo] 室友[shì yǒu]。 = I was looking for a roommate online.
一[yí] 个[gè] 叫[jiào] 圆圆[Yuán yuan|@Yuanyuan] 的[de] 人[rén] 说[shuō]：“我[wǒ] 很[hěn] 安静[ān jìng]，不[bù] 抽烟[chōu yān|to smoke]，爱[ài] 干净[gān jìng]。” = Someone called Yuanyuan wrote: "I'm quiet, I don't smoke, and I love a clean home."
星期[xīng qī] 六[liù]，有[yǒu] 人[rén] 敲门[qiāo mén|to knock on the door]。 = On Saturday, someone knocked.
我[wǒ] 打开[dǎ kāi|to open] 门[mén]……门[mén] 外[wài] 是[shì] 一[yì] 只[zhī] 大[dà] 熊猫[xióng māo]！ = I opened the door… outside stood a giant panda!
P: 你[nǐ] 好[hǎo]，我[wǒ] 是[shì] 圆圆[Yuán yuan]。 我[wǒ] 的[de] 行李[xíng li|luggage] 有点儿[yǒu diǎn r] 多[duō]。 = Hi, I'm Yuanyuan. I have a bit of luggage.
它[tā] 后面[hòu miàn] 有[yǒu] 十[shí] 箱[xiāng|box (measure)] 竹子[zhú zi]。 = Behind it were ten boxes of bamboo.
`,
  },
  {
    ...SERIES, id: 'panda-ep2', ep: 2, topics: ['animals', 'food', 'humor'], emoji: '🎋', cast,
    title: '早饭[zǎo fàn]', en: 'Breakfast',
    lines: `
第二[dì èr] 天[tiān] 早上[zǎo shang]，我[wǒ] 被[bèi] 奇怪[qí guài] 的[de] 声音[shēng yīn] 吵[chǎo|noisy; to disturb] 醒[xǐng|to wake up] 了[le]。 = The next morning, a strange noise woke me up.
咔嚓[kā chā|crunch!]，咔嚓[kā chā]，咔嚓[kā chā]…… = Crunch, crunch, crunch…
圆圆[Yuán yuan] 坐[zuò] 在[zài] 厨房[chú fáng] 里[lǐ]，正在[zhèng zài] 吃[chī] 竹子[zhú zi]。 = Yuanyuan was sitting in the kitchen, eating bamboo.
N: 你[nǐ] 几[jǐ] 点[diǎn] 起床[qǐ chuáng] 的[de]？ = What time did you get up?
P: 四[sì] 点[diǎn]。 我[wǒ] 每天[měi tiān] 要[yào] 吃[chī] 十[shí] 几[jǐ] 个[gè] 小时[xiǎo shí]，所以[suǒ yǐ] 要[yào] 早[zǎo|early] 点儿[diǎn r|a bit] 开始[kāi shǐ]。 = Four. I eat for over ten hours a day, so I start early.
N: ……那[nà] 我[wǒ] 的[de] 面包[miàn bāo] 呢[ne]？ = …Then where's my bread?
P: 面包[miàn bāo]？ 哦[ò|oh]，那个[nà ge] 是[shì] 甜点[tián diǎn|dessert]。 = Bread? Oh, that was dessert.
`,
  },
  {
    ...SERIES, id: 'panda-ep3', ep: 3, topics: ['animals', 'work', 'food'], emoji: '☕', cast,
    title: '找[zhǎo] 工作[gōng zuò]', en: 'Job hunting',
    lines: `
P: 我[wǒ] 想[xiǎng] 找[zhǎo] 一[yí] 个[gè] 工作[gōng zuò]。 竹子[zhú zi] 太[tài] 贵[guì] 了[le]。 = I want to find a job. Bamboo is too expensive.
N: 你[nǐ] 会[huì] 做[zuò] 什么[shén me]？ = What can you do?
P: 我[wǒ] 会[huì] 吃[chī]、 会[huì] 睡[shuì|to sleep]，还[hái] 会[huì] 很[hěn] 可爱[kě ài]。 = I can eat, I can sleep, and I can be very cute.
第二[dì èr] 天[tiān]，圆圆[Yuán yuan] 开始[kāi shǐ] 在[zài] 楼[lóu] 下[xià] 的[de] 咖啡[kā fēi] 店[diàn|shop] 工作[gōng zuò]。 = The next day, Yuanyuan started working at the coffee shop downstairs.
它[tā] 不[bú] 会[huì] 做[zuò] 咖啡[kā fēi]，可是[kě shì|but] 客人[kè rén] 多[duō] 了[le] 三[sān] 倍[bèi|times (multiplier)]。 = It can't make coffee, but customers tripled.
大家[dà jiā] 都[dōu] 想[xiǎng] 跟[gēn] 它[tā] 拍照[pāi zhào|to take photos]。 = Everybody wants a photo with it.
`,
  },
  {
    ...SERIES, id: 'panda-ep4', ep: 4, topics: ['animals', 'gaming', 'tech'], emoji: '🎮', cast,
    title: '游戏[yóu xì] 高手[gāo shǒu|master; pro]', en: 'Gaming pro',
    lines: `
晚上[wǎn shang]，我[wǒ] 在[zài] 打[dǎ] 游戏[yóu xì]，一直[yì zhí] 输[shū]。 = At night, I was gaming and kept losing.
P: 我[wǒ] 可以[kě yǐ] 试[shì] 试[shi] 吗[ma]？ = Can I give it a try?
N: 你[nǐ]？ 你[nǐ] 的[de] 手[shǒu|hand; paw] 那么[nà me|so; that] 大[dà]…… = You? With paws that big…
十[shí] 分钟[fēn zhōng] 以后[yǐ hòu]，圆圆[Yuán yuan] 赢[yíng] 了[le] 五[wǔ] 局[jú|round; match]。 = Ten minutes later, Yuanyuan had won five matches.
一[yí] 个[gè] 月[yuè] 以后[yǐ hòu]，它[tā] 开始[kāi shǐ] 直播[zhí bō] 了[le]。 = A month later, it started livestreaming.
现在[xiàn zài] 它[tā] 有[yǒu] 一[yì] 百[bǎi] 万[wàn] 个[gè] 粉丝[fěn sī|fans; followers]。 我[wǒ] 有[yǒu] 十[shí] 二[èr] 个[gè]。 = Now it has a million followers. I have twelve.
`,
  },
  {
    ...SERIES, id: 'panda-ep5', ep: 5, topics: ['animals', 'relationships', 'daily'], emoji: '🏥', cast,
    title: '圆圆[Yuán yuan|@Yuanyuan] 生病[shēng bìng] 了[le]？', en: 'Is Yuanyuan sick?',
    lines: `
有[yǒu] 一[yì] 天[tiān]，圆圆[Yuán yuan] 不[bù] 吃[chī] 竹子[zhú zi] 了[le]。 = One day, Yuanyuan stopped eating bamboo.
它[tā] 躺[tǎng|to lie down] 在[zài] 沙发[shā fā|sofa] 上[shàng]，一[yí] 句[jù|sentence (measure)] 话[huà|words] 也[yě] 不[bù] 说[shuō]。 = It lay on the sofa without saying a word.
我[wǒ] 很[hěn] 担心[dān xīn]，马上[mǎ shàng] 带[dài] 它[tā] 去[qù] 医院[yī yuàn]。 = I was worried and took it to the hospital right away.
D: 我[wǒ] 检查[jiǎn chá] 了[le]，它[tā] 没有[méi yǒu] 生病[shēng bìng]。 = I've examined it. It's not sick.
D: 它[tā] 只[zhǐ] 是[shì]……想[xiǎng] 家[jiā] 了[le]。 = It's just… homesick.
`,
  },
  {
    ...SERIES, id: 'panda-ep6', ep: 6, topics: ['animals', 'food', 'relationships'], emoji: '🎂', cast,
    title: '竹子[zhú zi] 蛋糕[dàn gāo]', en: 'Bamboo cake',
    lines: `
我[wǒ] 想[xiǎng] 让[ràng] 圆圆[Yuán yuan] 高兴[gāo xìng] 一点儿[yì diǎn r]。 = I wanted to cheer Yuanyuan up.
我[wǒ] 在[zài] 网上[wǎng shàng] 问[wèn] 它[tā] 的[de] 粉丝[fěn sī]：熊猫[xióng māo] 喜欢[xǐ huan] 什么[shén me]？ = I asked its fans online: what do pandas like?
一[yí] 万[wàn] 个[gè] 人[rén] 回答[huí dá]：“竹子[zhú zi] 蛋糕[dàn gāo]！” = Ten thousand people replied: "Bamboo cake!"
所以[suǒ yǐ] 我[wǒ] 做[zuò] 了[le] 一[yí] 个[gè] 竹子[zhú zi] 蛋糕[dàn gāo]。 很[hěn] 难看[nán kàn|ugly]。 = So I made a bamboo cake. It was ugly.
圆圆[Yuán yuan] 看到[kàn dào|to see] 蛋糕[dàn gāo]，笑[xiào] 了[le]。 一[yì] 口[kǒu] 就[jiù] 吃[chī] 完[wán] 了[le]。 = Yuanyuan saw the cake and smiled. Finished it in one bite.
P: 谢谢[xiè xie] 你[nǐ]。 可是[kě shì]……我[wǒ] 有[yǒu] 一[yí] 件[jiàn] 事[shì|matter; thing] 要[yào] 告诉[gào su] 你[nǐ]。 = Thank you. But… there's something I need to tell you.
`,
  },
  {
    ...SERIES, id: 'panda-ep7', ep: 7, topics: ['animals', 'relationships', 'travel'], emoji: '📞', cast,
    title: '妈妈[mā ma] 的[de] 电话[diàn huà|phone call]', en: "Mom's phone call",
    lines: `
P: 我[wǒ] 妈妈[mā ma] 给[gěi] 我[wǒ] 打[dǎ] 电话[diàn huà] 了[le]。 = My mom called me.
P: 她[tā] 说[shuō] 四川[Sì chuān|@Sichuan] 的[de] 竹子[zhú zi] 今年[jīn nián] 特别[tè bié] 好[hǎo]，让[ràng] 我[wǒ] 回[huí] 家[jiā]。 = She says Sichuan's bamboo is especially good this year, and she wants me home.
N: 你[nǐ] 要[yào] 走[zǒu] 了[le] 吗[ma]？ = You're leaving?
P: 我[wǒ] 不[bù] 知道[zhī dào]。 我[wǒ] 想[xiǎng] 家[jiā]，可是[kě shì] 我[wǒ] 也[yě] 喜欢[xǐ huan] 这儿[zhè r]。 = I don't know. I miss home, but I like it here too.
那[nà] 天[tiān] 晚上[wǎn shang]，我们[wǒ men] 都[dōu] 没有[méi yǒu] 睡[shuì] 好[hǎo]。 = That night, neither of us slept well.
第二[dì èr] 天[tiān] 早上[zǎo shang]，厨房[chú fáng] 里[lǐ] 没有[méi yǒu] “咔嚓[kā chā]” 的[de] 声音[shēng yīn]…… = The next morning, there was no "crunch" from the kitchen…
`,
  },
  {
    ...SERIES, id: 'panda-ep8', ep: 8, topics: ['animals', 'relationships', 'humor'], emoji: '🚪', cast,
    title: '再见[zài jiàn]？', en: 'Goodbye?',
    lines: `
我[wǒ] 跑[pǎo] 到[dào] 圆圆[Yuán yuan] 的[de] 房间[fáng jiān]。 竹子[zhú zi] 都[dōu] 不[bú] 见[jiàn] 了[le]。 = I ran to Yuanyuan's room. All the bamboo was gone.
桌子[zhuō zi] 上[shàng] 有[yǒu] 一[yì] 张[zhāng] 纸条[zhǐ tiáo|note]：“谢谢[xiè xie] 你[nǐ] 的[de] 蛋糕[dàn gāo]。” = On the desk was a note: "Thank you for the cake."
我[wǒ] 很[hěn] 难过[nán guò]，一[yí] 个[gè] 人[rén] 坐[zuò] 在[zài] 沙发[shā fā] 上[shàng]。 = Heartbroken, I sat alone on the sofa.
这[zhè] 时候[shí hou]，有[yǒu] 人[rén] 敲门[qiāo mén]。 = Just then, someone knocked.
门[mén] 外[wài] 是[shì] 圆圆[Yuán yuan]，还[hái] 有[yǒu] 它[tā] 的[de] 妈妈[mā ma]、 爸爸[bà ba] 和[hé] 弟弟[dì di]。 = Outside was Yuanyuan — with its mom, dad and little brother.
P: 我[wǒ] 的[de] 家人[jiā rén|family members] 想[xiǎng] 来[lái] 看看[kàn kan|to take a look]。 他们[tā men] 能[néng] 住[zhù] 一[yí] 个[gè] 月[yuè] 吗[ma]？ = My family wanted to visit. Can they stay for a month?
`,
  },
];
