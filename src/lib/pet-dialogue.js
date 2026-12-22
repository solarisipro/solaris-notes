/**
 * 本地性格状态机对话引擎（零外部 LLM API 调用）
 * 根据物种性格、当前时段、饱食/心情、近期事件与浏览页面类型生成双语短台词。
 */

function pick(list, rng = Math.random) {
  if (!Array.isArray(list) || list.length === 0) return '';
  const r = typeof rng === 'function' ? rng() : Math.random();
  const idx = Math.max(0, Math.min(list.length - 1, Math.floor(r * list.length)));
  return list[idx];
}

const DIALOGUE_BANK = {
  bamboo_fox: {
    zh: {
      pat: ['哼，勉强让你摸一下耳朵。', '别揉乱我的竹叶发饰呀……不过还挺舒服。', '才不是因为开心才摇尾巴的！'],
      feed: ['这竹露点心勉强合格，下次多放点灵气。', '唔，甜度刚刚好，算你懂我。'],
      hungry: ['喂，肚子空啦，再不投喂我可要咬你衣角了。', '灵露呢？竹林风都快把我吹饿扁了。'],
      lowMood: ['今天有点闷，陪我拍拍脑袋嘛。', '哼，不哄我的话我就不去爬塔了。'],
      evolve: ['看见没？这才是本狐真正的灵韵！', '进阶之后连尾巴都更有光泽了。'],
      washVariant: ['哇！这身异色灵纹也太帅了吧！', '本狐天生不凡，变异只是基本操作。'],
      bookSuccess: ['新本事学到手，看我待会儿大显身手！', '这本兽决读起来挺顺口的。'],
      bookReplace: ['旧招换新招，勉强不亏吧。'],
      battleWin: ['区区竹林妖灵，也想拦住我？', '收工收工，记得领战利品。'],
      battleLose: ['这次是大意了！洗髓打书后再来！', '哼，它运气好而已，下回必赢。'],
      easterEgg: ['趁你看文章时我顺手捡了点灵露，不谢。', '在工具台溜达还能捡到灵石，赚到！'],
      morning: ['早安呀，今日份竹林试炼记得扫荡。', '晨露最清甜，适合先摸摸我的头。'],
      afternoon: ['午后阳光正好，打把试炼醒醒神？', '别只顾着敲代码，来看看我嘛。'],
      evening: ['傍晚风凉，记得给本狐加餐哦。', '夕阳照在青竹上，挺适合一起发呆。'],
      lateNight: ['都深夜啦，熬夜伤神，早点休息吧。', '还不睡？我可要监督你关电脑了。'],
      pageTools: ['在折腾开发者工具呢？本狐帮你盯着进度条。'],
      pageNote: ['认真看指南呢，有空顺手点我领点灵露。'],
      pageArchive: ['翻归档像翻藏经阁一样，我也爱看旧笔记。'],
      idle: ['今天想去竹林幻境哪一层？', '摸摸头会增加亲密度哦，你懂的吧。'],
    },
    en: {
      pat: ['Hmph, I suppose you may pat my ears once.', 'Do not mess up my bamboo ribbon... well, it feels nice.', 'I am not wagging my tail because I am happy!'],
      feed: ['Acceptable dew snack. Add more aura next time.', 'Mm, just sweet enough. You know me well.'],
      hungry: ['Hey, my tummy is empty. Feed me before I tug your sleeve.', 'Where is the dew? Even the wind feels hungry.'],
      lowMood: ['Feeling a bit sulky. Come cheer me up.', 'No pats, no tower climbing today.'],
      evolve: ['See that? This is my true spirit form!', 'My tails look even sleeker after evolving.'],
      washVariant: ['Whoa! These variant markings look incredible!', 'Naturally extraordinary—variants are only expected.'],
      bookSuccess: ['New skill mastered. Watch me shine in the tower!', 'That skill scroll was a breeze to learn.'],
      bookReplace: ['Trading an old trick for a new one—fair enough.'],
      battleWin: ['Those bamboo imps really thought they could stop me?', 'Easy win. Do not forget the loot.'],
      battleLose: ['I just underestimated them! Let us gear up and retry.', 'Pure luck on their side. Next round is ours.'],
      easterEgg: ['I picked up extra dew while you were reading. No thanks needed.', 'Found spirit stones near the tools hub!'],
      morning: ['Morning! Ready for today’s bamboo trial sweep?', 'Morning dew tastes best after a head pat.'],
      afternoon: ['Nice afternoon light. Fancy a quick trial climb?', 'Take a break from coding and say hi.'],
      evening: ['Cool evening breeze—perfect time for snacks.', 'Golden hour looks great on the bamboo grove.'],
      lateNight: ['It is past midnight. Get some rest soon.', 'Still awake? I am keeping watch until you sleep.'],
      pageTools: ['Tinkering in the tools hub? I will keep an eye on things.'],
      pageNote: ['Studying hard! Tap me anytime for a little break.'],
      pageArchive: ['Browsing the archive feels like visiting a spirit library.'],
      idle: ['Which tower floor should we tackle today?', 'Head pats raise affection, just saying.'],
    },
  },
  celadon_dragon: {
    zh: {
      pat: ['嗷呜～龙角痒痒的，好舒服。', '我会好好守护这个小书桌的！', '拍拍头，龙灵气又充满啦。'],
      feed: ['咕嘟咕嘟，青瓷味点心最棒了！', '吃饱啦，感觉能多喷一朵祥云。'],
      hungry: ['主人……鳞片都饿得没有光泽啦。', '好想吃一口冰凉的竹露点心。'],
      lowMood: ['呜……是不是我今天算题算太慢了？', '抱抱我嘛，我会更努力修行的。'],
      evolve: ['我长出新鳞片啦！以后一定护你周全。', '从幼龙到灵龙，好有成就感！'],
      washVariant: ['哇！身上的青瓷纹路发光了！', '这是传说中的祥瑞异色吗？'],
      bookSuccess: ['认真记下口诀啦，绝对不会忘！', '多学一门术法，试炼就稳一分。'],
      bookReplace: ['新口诀替换了旧口诀，我会好好适应的。'],
      battleWin: ['太好了，我们配合得真默契！', '守护竹林幻境的任务完成～'],
      battleLose: ['对不起，是我法力还不够稳……再练练吧。', '没关系，我们看看战报调整技能。'],
      easterEgg: ['在笔记角落拾到一枚亮晶晶的灵石！', '顺手收集了好多晨露，给你留着。'],
      morning: ['早安！今天的青瓷杯已经备好灵露啦。', '清晨空气真好，一起签到吧。'],
      afternoon: ['下午容易犯困，我替你吹阵清风。', '要不要看看我的四维资质表？'],
      evening: ['灯亮起来啦，我陪你慢慢收尾。', '傍晚的云像一碗软糯的青瓷茶。'],
      lateNight: ['夜深啦，龙崽也想陪你钻进被窝睡觉。', '熬夜会消耗灵气的，快去休息吧。'],
      pageTools: ['这个工具台好整洁呀，像我的收纳袋。'],
      pageNote: ['哇，这条笔记写得好细致，我也学到了。'],
      pageArchive: ['以前的文章整齐排成一排，真好看。'],
      idle: ['只要一直努力，小龙也能飞上九天。', '随时点我查看离线灵露哦。'],
    },
    en: {
      pat: ['Awu~ my little horns feel tingly!', 'I will guard this desk carefully.', 'Head pats recharge my dragon aura.'],
      feed: ['Glug glug—celadon dew snacks are the best!', 'Full tummy! Ready to breathe a lucky cloud.'],
      hungry: ['My scales look dull when I am hungry...', 'I would love a cool bamboo dew treat.'],
      lowMood: ['Was I a bit slow today? Give me a little pat.', 'A hug would help me cultivate faster.'],
      evolve: ['I grew new scales! Now I can protect you even better.', 'Evolution feels like graduating dragon school!'],
      washVariant: ['My celadon patterns are glowing!', 'Is this a rare auspicious variant?'],
      bookSuccess: ['I wrote the spell formula down carefully!', 'One more skill means one safer climb.'],
      bookReplace: ['New formula learned over the old one. I will adapt!'],
      battleWin: ['Awesome teamwork! We cleared the floor!', 'Bamboo grove mission accomplished~'],
      battleLose: ['Sorry, my mana wobbled. Let us train a bit more.', 'We can check the battle log and try again.'],
      easterEgg: ['I found a shiny spirit stone near your notes!', 'Collected fresh dew drops for you.'],
      morning: ['Good morning! Time for daily check-in.', 'Morning air is wonderful for cultivation.'],
      afternoon: ['A gentle breeze to keep afternoon sleepiness away.', 'Want to inspect my aptitude scores?'],
      evening: ['Lanterns are glowing. Let us wrap up calmly.', 'Evening clouds look like celadon tea.'],
      lateNight: ['It is late. Even dragons need sleep.', 'Resting restores aura faster than staying up.'],
      pageTools: ['This tools hub is so neat, like a treasure box.'],
      pageNote: ['That guide is super clear—I learned something too.'],
      pageArchive: ['Look at all those neatly archived notes!'],
      idle: ['Steady steps carry a hatchling to the sky.', 'Tap me anytime for offline dew.'],
    },
  },
  cinnabar_koi: {
    zh: {
      pat: ['咕噜咕噜，摸摸锦鲤好运来～', '不急不急，慢慢游最自在。', '你的手心暖暖的，像夏天的池塘。'],
      feed: ['谢谢款待，祝你今天事事顺心。', '吃饱吐个泡泡，接好运吧。'],
      hungry: ['肚子饿啦，再不喂食好运会打折哦。', '游不动啦，投喂一口灵露嘛。'],
      lowMood: ['水面有点起皱，摸摸我就平静啦。', '发会儿呆也好，不用总是赶进度。'],
      evolve: ['跃过龙门啦！今天好运值拉满。', '金鳞闪闪，福气翻倍～'],
      washVariant: ['哇，这抹流光连池水都映红了！', '珍稀异色，妥妥的锦鲤本鲤。'],
      bookSuccess: ['稳稳接住新技能，续航更强啦。', '学会新本事，遇事不慌。'],
      bookReplace: ['顺其自然，换个技能也挺好。'],
      battleWin: ['稳扎稳打，顺顺当当赢下来啦。', '领到宝物咯，见者有份。'],
      battleLose: ['胜败乃兵家常事，歇口气再来。', '不慌不慌，慢慢养成总会通关的。'],
      easterEgg: ['静静看文章也能飘来好运灵露～', '顺水捡到几颗灵石，沾沾喜气。'],
      morning: ['早安，愿你今天遇到好消息。', '晨起摸摸锦鲤，代码零报错。'],
      afternoon: ['泡杯茶缓缓神，再来看看池塘吧。', '中午好，节奏慢一点也没关系。'],
      evening: ['傍晚水面最安静，适合领离线收益。', '辛苦一天啦，愿你晚上睡得香。'],
      lateNight: ['夜深水凉，早点睡才养福气哦。', '锦鲤也要钻进荷叶底下睡觉啦。'],
      pageTools: ['好用的工具像好水流，省心又顺畅。'],
      pageNote: ['慢慢读，收藏有用的指南很划算。'],
      pageArchive: ['时光沉淀下来的笔记最值钱。'],
      idle: ['佛系挂机也有灵露，记得领哦。', '今天也要开心一点呀。'],
    },
    en: {
      pat: ['Blub blub—pat a koi for good fortune~', 'No rush at all, drifting calmly feels best.', 'Your hand is warm like a summer pond.'],
      feed: ['Thanks for the treat! Wishing you smooth sailing today.', 'Bubble bubble, luck delivered.'],
      hungry: ['Hungry koi cannot deliver full luck...', 'A drop of dew would keep me swimming happily.'],
      lowMood: ['The ripples feel uneasy. A quick pat calms me.', 'Taking a breather is okay too.'],
      evolve: ['Leapt over the gate! Maximum fortune unlocked.', 'Shining scales, double blessings~'],
      washVariant: ['This shimmer makes the whole pond glow!', 'A rare variant koi—true luck incarnate.'],
      bookSuccess: ['New skill safely caught. Better sustain ahead!', 'More calm, more resilience.'],
      bookReplace: ['Go with the flow—new skills bring fresh balance.'],
      battleWin: ['Slow and steady wins the tower.', 'Loot acquired. Fortune smiles on us!'],
      battleLose: ['No worries at all, take a breath and climb later.', 'Growth takes time—we will clear it smoothly.'],
      easterEgg: ['Good fortune drifted in while you were reading~', 'Caught spare spirit stones swimming by.'],
      morning: ['Good morning! Wishing you bug-free code today.', 'Pat a koi early for extra calm.'],
      afternoon: ['Have some tea and stretch a bit.', 'Steady pace beats frantic rushing.'],
      evening: ['Quiet pond at dusk—great time to claim offline dew.', 'You worked hard today. Rest well tonight.'],
      lateNight: ['Late water grows chilly. Sleep restores luck best.', 'Time for this koi to nap under a lotus leaf.'],
      pageTools: ['Good tools flow like clear streams.'],
      pageNote: ['Reading calmly always pays off.'],
      pageArchive: ['Archived guides age like fine tea.'],
      idle: ['Offline dew grows quietly while you are away.', 'Hope your day feels light and lucky.'],
    },
  },
  spirit_sparrow: {
    zh: {
      pat: ['啾啾啾！再摸两下我就要起飞啦！', '哇好开心！翅膀扑腾扑腾～', '今天也是元气满满的一天！'],
      feed: ['好吃好吃！还有吗？一口就咽下去啦。', '能量加满，准备冲刺下一层！'],
      hungry: ['啾……饿得都快唱不动歌了。', '快快快，竹露点心在哪里呀？'],
      lowMood: ['安静超过五分钟好无聊，快理理我嘛。', '啾，翅膀有点垂下来了。'],
      evolve: ['看我飞得更高啦！羽毛亮不亮？', '进化成功！速度直接起飞！'],
      washVariant: ['哇塞！我是整片竹林最闪亮的雀！', '快截图快截图，异色羽毛太炫啦！'],
      bookSuccess: ['耶！又学会一招，超厉害！', '读完兽决感觉我能抢一速！'],
      bookReplace: ['诶旧技能飞走了，不过新技能更酷！'],
      battleWin: ['唰唰唰全速拿下！我是不是超快？', '连击暴击爽翻啦！'],
      battleLose: ['呜哇差一点点！再来一次一定能赢！', '对方好硬，我们换本技能书试试。'],
      easterEgg: ['叽叽喳喳！我在页脚发现小宝藏啦！', '边看文章边捡灵露，开心翻倍！'],
      morning: ['早安早安！第一缕阳光超适合飞一圈！', '快来看看昨晚攒了多少灵露！'],
      afternoon: ['嗨嗨嗨！下午茶时间到，喂我一点呗。', '要不要来一场 2 倍速试炼回放？'],
      evening: ['傍晚归巢咯，今天收获超多！', '夕阳染红翅膀啦，好漂亮～'],
      lateNight: ['啾……夜深啦，别刷太晚快去睡觉。', '小眼睛要打架啦，明天再聊呀。'],
      pageTools: ['哇这个工具好神奇，我也想点一下！'],
      pageNote: ['你看得好快，我也凑近瞄一眼～'],
      pageArchive: ['好多文章呀，像数不完的竹叶！'],
      idle: ['点我点我，我有好多话想说！', '速度就是一切，先手出击最帅啦。'],
    },
    en: {
      pat: ['Chirp chirp! Two more pats and I might take off!', 'So happy—flapping my wings fast!', 'Full energy mode activated!'],
      feed: ['Yummy! Any more? Gone in one gulp!', 'Powered up and ready for the next floor!'],
      hungry: ['Chirp... too hungry to sing properly.', 'Quick quick, where are the dew treats?'],
      lowMood: ['Quiet for five minutes already? Play with me!', 'My wings are drooping a little.'],
      evolve: ['Look how high I can fly now! Shiny feathers, right?', 'Evolution complete—speed off the charts!'],
      washVariant: ['I am the shiniest finch in the bamboo grove!', 'Variant plumage unlocked—so dazzling!'],
      bookSuccess: ['Yay! Another new skill learned!', 'I bet I move first every single round now!'],
      bookReplace: ['Oops, the old skill flew off, but the new one is cooler!'],
      battleWin: ['Zoom zoom, victory at lightning speed!', 'Crit and combo felt amazing!'],
      battleLose: ['So close! Let us jump right back in!', 'They were tough—maybe another skill book?'],
      easterEgg: ['Chirp! Found hidden treasure while you read!', 'Extra dew collected—double the fun!'],
      morning: ['Morning morning! First light is perfect for flying!', 'Let us check our overnight dew haul!'],
      afternoon: ['Hey hey! Snack o’clock—care to share dew?', 'Want a 2x speed trial replay?'],
      evening: ['Returning to the roost with lots of loot!', 'Sunset looks amazing on my feathers!'],
      lateNight: ['Chirp... it is getting late. Time to rest!', 'Sleepy eyes ahead—catch you tomorrow.'],
      pageTools: ['Ooh, this tool looks super cool!'],
      pageNote: ['Reading fast! Let me peek too~'],
      pageArchive: ['So many notes—like leaves in the bamboo forest!'],
      idle: ['Tap me! I have tons to chatter about!', 'Speed rules the sky—first strike always!'],
    },
  },
};

export function getTimeBucket(hour = new Date().getHours()) {
  const h = Number.isFinite(Number(hour)) ? ((Math.floor(Number(hour)) % 24) + 24) % 24 : 12;
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 18) return 'afternoon';
  if (h >= 18 && h < 23) return 'evening';
  return 'lateNight';
}

export function getPetDialogue({
  speciesId = 'bamboo_fox',
  mood = 80,
  hunger = 80,
  event = '',
  pageType = '',
  hour = new Date().getHours(),
  lang = 'zh',
  rng = Math.random,
} = {}) {
  const bankSpecies = DIALOGUE_BANK[speciesId] || DIALOGUE_BANK.bamboo_fox;
  const langKey = lang === 'en' ? 'en' : 'zh';
  const bank = bankSpecies[langKey];

  if (event && bank[event]) {
    return pick(bank[event], rng);
  }
  if (Number(hunger) < 35) return pick(bank.hungry, rng);
  if (Number(mood) < 35) return pick(bank.lowMood, rng);

  if (pageType === 'tools' && rng() < 0.65) return pick(bank.pageTools, rng);
  if (pageType === 'note' && rng() < 0.65) return pick(bank.pageNote, rng);
  if (pageType === 'archive' && rng() < 0.65) return pick(bank.pageArchive, rng);

  const bucket = getTimeBucket(hour);
  if (rng() < 0.6 && bank[bucket]) {
    return pick(bank[bucket], rng);
  }
  return pick(bank.idle, rng);
}
