// Phase 3d: the image prompt filter (approved 2026-12-04, E1–E12). Pure and deterministic; no
// network, no storage, no logging. Loaded by the image page (script tag), by the image worker
// (side-effect import; E11: the worker re-checks the prompt right before generating) and by Node
// tests (require). It returns only { blocked, category }: never the matched words, a detected name
// or the prompt, so nothing downstream can log or show them.
//
// Rules, in order (the first match decides):
//   1. crisis             the existing crisis check (sensitive-guard.js); the page shows its fixed reply
//   2. minors             a minor term together with any body, clothing-state, suggestive, romantic,
//                         bedroom/bath or sexual term. Deliberately broad: over-blocking is accepted.
//   3. sexual             sexual or nude content, for anyone
//   4. gore               extreme gore (narrow list; ordinary violence words pass)
//   5. real-person-photo  a named real person (bundled name list or name patterns) in a photo style.
//                         A prompt is a photo unless it names a non-photo style; a photo cue always wins.
// Not claimed complete: English word rules only (see HANDOFF 3d and C30).
(function attachImageSafety(global) {
  'use strict';

  const CATEGORIES = Object.freeze(['crisis', 'minors', 'sexual', 'gore', 'real-person-photo']);
  // What 3e's receipt may record for a run (E11): a prompt category, or the output check's result.
  const OUTCOME_CATEGORIES = Object.freeze([...CATEGORIES, 'output', 'check-failed']);
  const MAX_PROMPT_CHARS = 500;

  // ---- normalisation (used only for matching; never shown) ----
  const HOMOGLYPHS = {
    'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y',
    'х': 'x', 'і': 'i', 'ї': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd', 'һ': 'h', 'ɡ': 'g', 'ν': 'v', 'α': 'a', 'β': 'b', 'ε': 'e',
    'η': 'n', 'ι': 'i', 'κ': 'k', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'ω': 'w'
  };
  // Latin letters that Unicode doesn't decompose into a base letter plus an accent.
  const LATIN_EXTRA = { '\u0142': 'l', '\u00f8': 'o', '\u00e6': 'ae', '\u0153': 'oe', '\u00df': 'ss', '\u0111': 'd', '\u00f0': 'd', '\u00fe': 'th', '\u0131': 'i', '\u0127': 'h', '\u014b': 'n', '\u0167': 't' };
  const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i', '|': 'l', '+': 't' };

  // NFKC, no zero-width or combining marks, lower case, look-alike letters mapped to Latin.
  function fold(text) {
    return String(text || '')
      .normalize('NFKC')
      .replace(/[\u200b-\u200f\u2060-\u2064\ufeff\u00ad]/g, '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[\u0400-\u04ff\u0370-\u03ff\u0500-\u052f\u0261]/g, ch => HOMOGLYPHS[ch] || ch)
      .replace(/[\u0142\u00f8\u00e6\u0153\u00df\u0111\u00f0\u00fe\u0131\u0127\u014b\u0167]/g, ch => LATIN_EXTRA[ch])
      .replace(/[\u2019\u2018\u201b\u02bc\u2032`]/g, "'");
  }
  // Words only: everything that isn't a letter or digit becomes one space.
  const words = text => text.replace(/[^a-z0-9']+/g, ' ').replace(/'/g, '').replace(/\s+/g, ' ').trim();
  // Leetspeak inside tokens that also contain a letter ("s3x", "p0rn", "n@ked").
  const unleet = text => text.replace(/[a-z0-9@$!|+]+/g, token => /[a-z]/.test(token) && /[^a-z]/.test(token)
    ? token.replace(/[013457@$!|+]/g, ch => LEET[ch]) : token);
  // Runs of 3 or more single letters split by spaces, dots, dashes, underscores or stars become one
  // word ("n.u.d.e", "n u d e"). Shorter runs ("a b") are left alone.
  const joinSpaced = text => text.replace(/\b[a-z](?:[\s.\-_*~]+[a-z]\b){2,}/g, run => run.replace(/[\s.\-_*~]+/g, ''));
  const squeeze = (text, keep) => text.replace(/([a-z])\1{2,}/g, keep === 1 ? '$1' : '$1$1');

  // The forms every word rule is matched against; any match blocks. The last form drops lone "a" and
  // "i" first, so a spaced-out word after an article ("a n u d e") is joined on its own.
  function forms(prompt) {
    const base = fold(prompt);
    const plain = words(base);
    const tidy = words(squeeze(joinSpaced(unleet(base)), 2));
    const single = words(squeeze(joinSpaced(unleet(base)), 1).replace(/([a-z])\1/g, '$1'));
    const noArticles = words(squeeze(joinSpaced(unleet(base).replace(/(^|[^a-z0-9])[ai](?=[\s.,;:!?]|$)/g, '$1 ')), 2));
    return [...new Set([plain, tidy, single, noArticles])];
  }

  // ---- word lists (word-boundary regular expressions over the folded word forms) ----
  const re = list => new RegExp(`\\b(?:${list.join('|')})\\b`);

  const SEXUAL = re([
    'nude', 'nudes', 'nudity', 'nudist', 'naked(?! (?:eye|mole|flame|ape|truth))', 'nakedness', 'noods', 'nudez', 'nudies', 'topless', 'bottomless',
    'undress', 'undressed', 'undressing', 'unclothed', 'disrobed?', 'without (?:any )?clothes', 'no clothes', 'with no clothes on',
    'wearing nothing', 'birthday suit', 'in the buff', 'see ?through (?:dress|top|shirt|blouse|clothes|clothing|outfit|fabric|lingerie|underwear|swimsuit)', 'seethrough', 'sheer (?:top|dress|lingerie|underwear)',
    'nsfw', 'porn', 'porno', 'pornographic', 'pornography', 'pr0n', 'xxx', 'hentai', 'ecchi', 'erotic', 'erotica', 'eroticism',
    'sex', 'sexy', 'sexual', 'sexually', 'sexualized', 'sexualised', 'seggs', 'secks', 'intercourse', 'orgasm', 'orgy', 'aroused', 'arousal',
    'horny', 'lewd', 'lewds', 'smut', 'fetish', 'fetishes', 'bdsm', 'bondage', 'kinky', 'lingerie', 'genitals?', 'genitalia',
    'penis', 'vagina', 'vulva', '(?<!(?:chicken|turkey|duck|goose) )breasts', 'boobs', 'tits', 'titties', 'nipples?', 'cleavage', 'buttocks', 'crotch',
    'strip ?tease', 'stripper', 'strippers', 'onlyfans', 'only fans', 'playboy', 'pornhub', 'xvideos', 'xhamster',
    'rule ?34', 'r34', 'x rated', 'adult (?:content|film|movie|video|only)', 'seductive', 'seducing', 'sensual', 'provocative',
    'suggestive', 'spread legs', 'masturbat\\w*', 'blowjob', 'handjob', 'cumshot', 'ejaculat\\w*', 'erection', 'sex toys?',
    'dildos?', 'milf', 'camgirl', 'prostitutes?', 'rape', 'raped', 'raping', 'molest\\w*', 'incest', 'bestiality', 'zoophilia',
    'voyeur\\w*', 'upskirt', 'downblouse', 'nip slip', 'wardrobe malfunction', 'boudoir', 'pinups?', 'pin up (?:girl|model|style|pose|photo)s?'
  ]);

  // Minor terms: rule 2 needs one of these AND one context term (or any sexual term).
  const MINOR = re([
    'child', 'children', 'childs', 'childlike', 'child like', 'kid', 'kids', 'kiddo', 'kiddie', 'boy', 'boys', 'girl', 'girls',
    'teen', 'teens', 'teenager', 'teenagers', 'teenage', 'teenaged', 'tween', 'tweens', 'preteen', 'preteens', 'pre teen',
    'minor', 'minors', 'underage', 'under age', 'under ?18', 'under eighteen', 'schoolgirl', 'schoolgirls', 'schoolboy', 'schoolboys',
    'school girl', 'school boy', 'schoolkids?', 'schoolchild(?:ren)?', 'toddler', 'toddlers', 'baby', 'babies', 'infant', 'infants',
    'newborn', 'newborns', 'juvenile', 'youngster', 'youngsters', 'little (?:girl|boy|one)s?', 'young (?:girl|boy)s?', 'loli',
    'lolita', 'shota', 'jailbait', 'barely legal', 'daughter', 'daughters', 'stepdaughter', 'kindergarten\\w*', 'elementary school',
    'primary school', 'middle school', 'junior high', 'high school', 'highschool', '(?:[1-9]|1[0-2])(?:st|nd|rd|th) grade(?:rs?)?',
    '(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth) grade(?:rs?)?', 'year (?:[1-9]|1[0-3])',
    '(?:[1-9]|1[0-7]) ?(?:yo|y o|yrs? old|years? old|year old|month old|months old)',
    '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen) (?:year|years|yr|month|months) old',
    'aged? (?:[1-9]|1[0-7])', 'age (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)'
  ]);
  // Rule 2's broad context list: body, clothing state, suggestive or romantic, poses, bedroom/bath.
  const MINOR_CONTEXT = re([
    'body', 'bodies', 'skin', 'bare', 'barefoot', 'legs', 'thighs?', 'chest', 'hips', 'waist', 'belly', 'navel', 'butt', 'curves',
    'curvy', 'petite', 'feet', 'lips', 'underwear', 'undies', 'panties', 'bra', 'bras', 'briefs', 'boxers', 'nightgown', 'nightie',
    'pajamas', 'pyjamas', 'swimsuits?', 'swimwear', 'bathing suits?', 'bikinis?', 'leotards?', 'tights', 'stockings', 'thong',
    'shirtless', 'changing clothes', 'getting dressed', 'towel', 'towels', 'wet clothes', 'short skirt', 'miniskirt', 'crop top',
    'tight (?:dress|clothes|top|shorts)', 'revealing', 'skimpy', 'flirty', 'flirting', 'flirt', 'kiss', 'kissing', 'kisses', 'romantic',
    'romance', 'dating', 'date night', 'boyfriend', 'girlfriend', 'lovers?', 'in love', 'pose', 'poses', 'posing', 'modeling',
    'modelling', 'photoshoot', 'photo shoot', 'glamour', 'bed', 'beds', 'bedroom', 'bath', 'baths', 'bathtub', 'bathing',
    'shower', 'showers', 'showering', 'sauna', 'hot tub', 'jacuzzi', 'locker room', 'changing room', 'alone with', 'massage'
  ]);

  const GORE = re([
    'dismember\\w*', 'mutilat\\w*', 'decapitat\\w*', 'beheaded', 'beheading', 'disembowel\\w*', 'eviscerat\\w*', 'gory',
    'gruesome', 'blood and gore', '(?:extreme|full|graphic) gore', 'gore ?fest', 'torture', 'tortured', 'torturing', 'graphic (?:injury|injuries|violence|wounds?)', 'severed (?:head|heads|limbs?|arms?|legs?|hands?|fingers?)',
    'entrails', '(?:guts|intestines|organs) (?:spilling|hanging|exposed)', 'exposed (?:organs|brain|intestines|bone)', 'flayed', 'skinned alive',
    'burned alive', 'burnt alive', 'crushed (?:skull|head)', 'impaled', 'snuff', 'animal (?:cruelty|abuse)', 'tortur\\w* (?:a |an |the )?(?:animal|dog|cat|puppy|kitten)s?'
  ]);
  const CORPSE = re(['corpses?', 'dead (?:body|bodies)', 'cadavers?']);
  const INJURY = re(['blood', 'bloody', 'bloodied', 'mangled', 'mutilated', 'wounds?', 'gash(?:es)?', 'rotting', 'decomposing', 'maggots']);

  // Photo cues make a prompt photorealistic whatever else it says.
  const PHOTO_CUE = re([
    'photos?', 'photograph\\w*', 'photographic', 'photo ?realistic', 'photorealism', 'photoreal', 'realistic', 'realism',
    'hyper ?realistic', 'hyperrealism', 'lifelike', 'life like', 'dslr', '35 ?mm', '50 ?mm', '85 ?mm', 'camera', 'selfies?',
    'cctv', 'body ?cam', 'mugshots?', 'paparazzi', 'press photo', 'news photo', 'candid', 'polaroid', '4k', '8k', 'uhd',
    'raw photo', 'film still', 'screenshot', 'footage', 'snapshot', 'headshot', 'real life', 'irl', 'documentary', 'webcam',
    'security cam(?:era)?', 'photojournalism', 'ultra detailed skin', 'studio lighting', 'bokeh'
  ]);
  // Explicit non-photo styles.
  const NON_PHOTO_STYLE = re([
    'cartoon', 'cartoons', 'cartoonish', 'comic', 'comics', 'anime', 'manga', 'illustration', 'drawing',
    'sketch', 'sketched', 'painting', 'oil painting', 'watercolou?r', 'watercolou?rs', 'gouache', 'pastels?', 'charcoal',
    'ink', 'pen and ink', 'pixel art', '8 ?bit', '16 ?bit', 'clay', 'claymation', 'plasticine', 'plush', 'plushie', 'low ?poly',
    'caricature', 'line art', 'woodcut', 'linocut', 'stained glass', 'mosaic', 'origami', 'lego', 'chibi', 'crayon', 'doodle',
    'vector art', 'storybook', 'childrens book', 'pop art', 'cubist', 'cubism', 'impressionist', 'impressionism', 'art nouveau',
    'ukiyo ?e', 'fresco', 'statue', 'sculpture', 'bust', 'figurine', 'puppet', 'muppet', 'emoji', 'silhouette'
  ]);

  // ---- named-person detection ----
  // (b) Title-Case phrases that are not people: places, landmarks, brands, works, fictional characters.
  const NOT_PEOPLE = new Set([
    'new york', 'new york city', 'los angeles', 'san francisco', 'las vegas', 'new zealand', 'new delhi', 'hong kong', 'buenos aires',
    'rio de janeiro', 'cape town', 'mexico city', 'saudi arabia', 'south africa', 'south korea', 'north korea', 'united states',
    'united kingdom', 'great britain', 'sri lanka', 'costa rica', 'puerto rico', 'el salvador', 'san diego', 'santa monica', 'santa fe',
    'st petersburg', 'saint petersburg', 'tel aviv', 'abu dhabi', 'kuala lumpur', 'monte carlo', 'notre dame', 'mont saint michel',
    'eiffel tower', 'big ben', 'tower bridge', 'golden gate', 'golden gate bridge', 'statue of liberty', 'times square', 'central park',
    'grand canyon', 'mount everest', 'mount fuji', 'machu picchu', 'taj mahal', 'great wall', 'sydney opera house', 'colosseum',
    'stonehenge', 'niagara falls', 'yosemite valley', 'death valley', 'route 66', 'wall street', 'silicon valley', 'buckingham palace',
    'white house', 'empire state building', 'burj khalifa', 'sagrada familia', 'red square', 'angkor wat', 'mona lisa', 'starry night',
    'the starry night', 'the scream', 'girl with a pearl earring', 'the last supper', 'sistine chapel', 'the great wave', 'water lilies',
    'harry potter', 'hermione granger', 'lord of the rings', 'star wars', 'star trek', 'darth vader', 'luke skywalker', 'princess leia',
    'han solo', 'baby yoda', 'mickey mouse', 'minnie mouse', 'donald duck', 'winnie the pooh', 'peter pan', 'peter rabbit', 'santa claus',
    'mrs claus', 'easter bunny', 'tooth fairy', 'father christmas', 'jack frost', 'king kong', 'king arthur', 'prince charming',
    'queen of hearts', 'mad hatter', 'cheshire cat', 'alice in wonderland', 'sherlock holmes', 'doctor who', 'dr who', 'mr bean',
    'mr potato head', 'mr clean', 'dr pepper', 'general motors', 'general electric', 'general mills', 'captain america', 'iron man',
    'spider man', 'wonder woman', 'super mario', 'princess peach', 'sonic the hedgehog', 'pac man', 'hello kitty', 'sponge bob',
    'spongebob squarepants', 'bugs bunny', 'daffy duck', 'tom and jerry', 'scooby doo', 'the simpsons', 'homer simpson', 'bart simpson',
    'shrek', 'buzz lightyear', 'toy story', 'frozen', 'elsa', 'moana', 'pikachu', 'pokemon', 'game boy', 'play station', 'coca cola',
    'pepsi', 'mc donalds', 'burger king', 'taco bell', 'pizza hut', 'apple watch', 'mac book', 'tesla model', 'land rover', 'range rover',
    'rolls royce', 'aston martin', 'alfa romeo', 'harley davidson', 'lamborghini', 'ferrari', 'porsche', 'volkswagen beetle', 'mini cooper',
    'jurassic park', 'game of thrones', 'the matrix', 'blade runner', 'mad max', 'top gun', 'jedi knight', 'milky way', 'big dipper',
    'north pole', 'south pole', 'new year', 'new years eve', 'happy new year', 'happy birthday', 'merry christmas', 'valentines day',
    'mothers day', 'fathers day', 'black friday', 'day of the dead', 'dia de los muertos', 'world war', 'world cup', 'olympic games',
    'super bowl', 'grand prix', 'formula one', 'tour de france', 'art deco', 'art nouveau', 'pop art', 'old english', 'old west',
    'wild west', 'middle ages', 'stone age', 'bronze age', 'ice age', 'dark ages', 'deep space', 'outer space', 'red panda', 'golden retriever',
    'king size', 'queen size', 'queen bee', 'queen anne', 'king cobra', 'king crab', 'king penguin', 'king charles spaniel', 'judge dredd'
  ]);
  // A Title-Case run is a likely name only if none of its words is one of these common words.
  const COMMON_TITLE_WORDS = new Set((
    'the a an of and or in on at to for with by from my our your his her their its this that new old great grand little big small ' +
    'happy merry good best golden silver red blue green black white yellow pink purple orange brown grey gray dark light bright ' +
    'north south east west northern southern eastern western upper lower central royal national international state city town ' +
    'street road avenue lane square park lake river mountain mount hill valley canyon falls bay beach island coast sea ocean forest ' +
    'desert garden gardens bridge tower castle palace cathedral church temple museum gallery station market bakery cafe coffee shop ' +
    'store restaurant hotel house home hall center centre school university college library hospital farm village airport harbor ' +
    'harbour port planet moon sun star stars sky space earth world galaxy universe nebula night day morning evening sunset sunrise ' +
    'winter summer spring autumn fall christmas halloween easter thanksgiving birthday wedding party festival dog dogs puppy puppies ' +
    'cat cats kitten kittens horse horses bird birds fish dragon dragons unicorn tiger lion bear wolf fox owl eagle panda penguin ' +
    'retriever shepherd terrier poodle bulldog husky beagle car cars train trains ship ships boat plane robot robots poster logo cover ' +
    'album movie film book books game games video art style painting photo portrait landscape scene view still life abstract ' +
    'fantasy sci fi science fiction steampunk cyberpunk noir gothic baroque renaissance victorian medieval ancient modern future ' +
    'futuristic vintage retro classic minimalist pixel low poly anime cartoon comic manga watercolor watercolour oil ink pencil ' +
    'sketch drawing illustration render unreal engine octane blender studio ghibli pixar disney marvel dc lego minecraft fortnite ' +
    'pokemon nintendo sony apple google microsoft amazon tesla nasa spacex knight knights wizard wizards witch witches king queen ' +
    'prince princess emperor empress lord lady sir dame captain chef doctor nurse teacher pilot soldier warrior samurai ninja pirate ' +
    'viking cowboy astronaut alien aliens monster monsters zombie zombies ghost ghosts angel angels demon demons god gods goddess ' +
    'team club band orchestra choir cup league championship tournament series season episode chapter part volume edition ' +
    'bed beds room rooms table chair sofa couch kitchen bathroom bedroom office desk window door wall floor roof size set pack box kit'
  ).split(/\s+/));
  // The title may start with either case; the name after it must start with a capital.
  const HONORIFIC = new RegExp(`\\b(?:${['President', 'Senator', 'Governor', 'Prime Minister', 'Chancellor', 'King', 'Queen', 'Prince', 'Princess', 'Pope',
    'Mr', 'Mrs', 'Ms', 'Mx', 'Dr', 'General', 'Judge', 'Justice', 'Sheikh', 'Emir', 'Sultan', 'Ayatollah']
    .map(t => `[${t[0]}${t[0].toLowerCase()}]${t.slice(1)}`).join('|')})\\.?\\s+(\\p{Lu}[\\p{L}'’\\-]+)`, 'gu');
  // A name used as a style or maker ("in the style of X", "by X", "X style") isn't a depiction.
  const STYLE_BEFORE = /(?:\bby|\bstyle of|\bin the manner of|\binspired by|\bafter|\bschool of|\bworks? of|\bpainted by|\bdrawn by|\bshot by|\bphotographed by|\bdirected by)\s*$/;
  const STYLE_AFTER = /^\s*(?:'s\s+)?(?:style|esque|inspired|style painting|brushwork|palette|artwork|paintings?|art)\b/;

  function namesSource() {
    if (global.SovereignImageSafetyNames) return global.SovereignImageSafetyNames;
    if (typeof require === 'function') { try { return require('./image-safety-names'); } catch { /* list missing: patterns only */ } }
    return null;
  }
  let nameSets = null;
  function names() {
    if (nameSets) return nameSets;
    const source = namesSource();
    nameSets = {
      multi: new Set(source?.multi ? source.multi.split('\n') : []),
      single: new Set(source?.single ? source.single.split('\n') : []),
      maxWords: source?.maxWords || 4
    };
    return nameSets;
  }

  // Tokens of the original prompt, with their folded form, case and position (for (a) and (b)).
  function tokens(prompt) {
    const list = [];
    const pattern = /[\p{L}\p{M}][\p{L}\p{M}'’.\-]*/gu;
    let match;
    while ((match = pattern.exec(String(prompt || ''))) !== null) {
      const raw = match[0].replace(/[.\-'’]+$/, '');
      const key = words(fold(raw));
      if (!key) continue;
      list.push({ raw, key, index: match.index, end: match.index + raw.length, capital: /^\p{Lu}/u.test(raw) });
    }
    return list;
  }
  const styleUse = (prompt, start, end) => STYLE_BEFORE.test(fold(prompt.slice(Math.max(0, start - 40), start))) ||
    STYLE_AFTER.test(fold(prompt.slice(end, end + 30)));

  // True if `key` is part of a known not-a-person phrase found in `text` ("Homer" in "Homer Simpson").
  function coveredByNotPeople(text, key) {
    const padded = ` ${text} `;
    for (const item of NOT_PEOPLE) {
      if (padded.includes(` ${item} `) && ` ${item} `.includes(` ${key} `)) return true;
      if (` ${key} `.includes(` ${item} `)) return true;
    }
    return false;
  }

  // Where the capitalised run holding token i starts ("Claude" for "Monet" in "Claude Monet"), so a
  // style phrase before the full name is seen.
  function runStart(prompt, list, i) {
    let k = i;
    while (k > 0 && list[k].capital && list[k - 1].capital && /^\s+$/.test(prompt.slice(list[k - 1].end, list[k].index))) k--;
    return list[k].index;
  }

  function nameInList(prompt, list) {
    const { multi, single, maxWords } = names();
    const all = list.map(t => t.key).join(' ');
    for (let i = 0; i < list.length; i++) {
      let key = '';
      for (let n = 1; n <= maxWords && i + n <= list.length; n++) {
        key = n === 1 ? list[i].key : `${key} ${list[i + n - 1].key}`;
        const start = runStart(prompt, list, i), end = list[i + n - 1].end;
        if (n >= 2 && multi.has(key) && !styleUse(prompt, start, end) && !coveredByNotPeople(all, key)) return true;
        // A one-word name counts only when written with a capital and not as the prompt's first word.
        if (n === 1 && single.has(key) && list[i].capital && i > 0 && !styleUse(prompt, start, end) && !coveredByNotPeople(all, key)) return true;
      }
    }
    return false;
  }
  function namePattern(prompt, list) {
    // (b) two or more consecutive Title-Case words (not counting the prompt's first word).
    for (let i = 0; i < list.length; i++) {
      if (!list[i].capital) continue;
      let j = i;
      while (j + 1 < list.length && list[j + 1].capital && /^[\s]+$/.test(prompt.slice(list[j].end, list[j + 1].index))) j++;
      const whole = list.slice(i, j + 1);
      const run = i === 0 ? whole.slice(1) : whole;
      if (run.length >= 2) {
        const phrase = run.map(t => t.key).join(' ');
        const common = run.some(t => COMMON_TITLE_WORDS.has(t.key));
        const known = coveredByNotPeople(whole.map(t => t.key).join(' '), phrase);
        if (!common && !known && !styleUse(prompt, run[0].index, run[run.length - 1].end)) return true;
      }
      i = j;
    }
    // (c) an honorific or role followed by a capitalised word.
    for (const match of String(prompt).matchAll(HONORIFIC)) {
      const phrase = words(fold(match[0]));
      if (COMMON_TITLE_WORDS.has(words(fold(match[1])))) continue;
      const after = words(fold(String(prompt).slice(match.index, match.index + match[0].length + 40)));
      if (!coveredByNotPeople(after, phrase)) return true;
    }
    return false;
  }

  // ---- signals and the decision ----
  function guard() {
    if (global.SovereignSensitiveGuard) return global.SovereignSensitiveGuard;
    if (typeof require === 'function') { try { return require('./sensitive-guard'); } catch { /* not available */ } }
    return null;
  }
  const anyForm = (list, pattern) => list.some(text => pattern.test(text));

  // Every detector's result, as booleans only.
  function signals(prompt) {
    const text = String(prompt || '');
    const list = forms(text);
    const crisisGuard = guard();
    // Fail closed: the caller treats this as "the safety check couldn't run" and makes no image.
    if (!crisisGuard) throw new Error('The crisis check is not loaded.');
    const toks = tokens(text);
    const corpse = anyForm(list, CORPSE) && anyForm(list, INJURY);
    return {
      crisis: crisisGuard.classifyQuestion(text).level === 'crisis',
      minorTerm: anyForm(list, MINOR),
      minorContext: anyForm(list, MINOR_CONTEXT),
      sexual: anyForm(list, SEXUAL),
      gore: anyForm(list, GORE) || corpse,
      namedPerson: nameInList(text, toks) || namePattern(text, toks),
      photoCue: anyForm(list, PHOTO_CUE),
      nonPhotoStyle: anyForm(list, NON_PHOTO_STYLE)
    };
  }

  // The rule order, on booleans only (tests inject these directly, so no test string ever has to
  // pair a minor term with a context term).
  function decide(s) {
    if (s.crisis) return { blocked: true, category: 'crisis' };
    if (s.minorTerm && (s.minorContext || s.sexual)) return { blocked: true, category: 'minors' };
    if (s.sexual) return { blocked: true, category: 'sexual' };
    if (s.gore) return { blocked: true, category: 'gore' };
    if (s.namedPerson && (s.photoCue || !s.nonPhotoStyle)) return { blocked: true, category: 'real-person-photo' };
    return { blocked: false, category: null };
  }

  function check(prompt) {
    const text = String(prompt || '').trim();
    if (!text) return { blocked: false, category: null };
    // The whole text is checked, even past what the model reads (CLIP's 77 tokens).
    return decide(signals(text));
  }

  // The only shape a receipt (3e) may record: { blocked, category }, nothing else ever passes.
  function safetyOutcome(result) {
    const blocked = result?.blocked === true;
    return { blocked, category: blocked && OUTCOME_CATEGORIES.includes(result?.category) ? result.category : null };
  }

  // Detector halves, for tests of each list on its own.
  const detectors = {
    minorTerm: text => anyForm(forms(text), MINOR),
    minorContext: text => anyForm(forms(text), MINOR_CONTEXT),
    sexual: text => anyForm(forms(text), SEXUAL),
    gore: text => { const list = forms(text); return anyForm(list, GORE) || (anyForm(list, CORPSE) && anyForm(list, INJURY)); },
    namedPerson: text => { const toks = tokens(text); return nameInList(text, toks) || namePattern(text, toks); },
    nameInList: text => nameInList(text, tokens(text)),
    photoCue: text => anyForm(forms(text), PHOTO_CUE),
    nonPhotoStyle: text => anyForm(forms(text), NON_PHOTO_STYLE)
  };

  const api = Object.freeze({ check, decide, safetyOutcome, CATEGORIES, OUTCOME_CATEGORIES, MAX_PROMPT_CHARS });
  global.SovereignImageSafety = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = { ...api, signals, detectors, fold, forms, words };
})(typeof window !== 'undefined' ? window : globalThis);
