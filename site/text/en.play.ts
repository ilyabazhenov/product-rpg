import type { Ask, Gear, Play, Strike } from './ru.play.ts';

const gear: Gear[] = [
  { stat: 'sec', gear: 'Shield', name: 'Security', text: 'Secrets, vulnerabilities, outside input, signed updates.', checks: ['No secrets in the code or git history', 'An update installs only if its signature is valid'] },
  { stat: 'arm', gear: 'Armor', name: 'Reliability', text: 'What happens to the data when things go wrong.', checks: ['A sudden crash loses no data', 'Data from an old version survives an update'] },
  { stat: 'tst', gear: 'Gauntlets', name: 'Tests', text: 'Whether tests notice a break, or are simply green.', checks: ['Tests notice when the code is broken', 'Every risky spot has a test'] },
  { stat: 'ui', gear: 'Cape', name: 'Interface', text: 'People see it first, so it is usually in good shape.', checks: ['A new user reaches a first useful result without hints', 'Error messages say what happened and what to do'] },
  { stat: 'sp', gear: 'Boots', name: 'Speed', text: 'Launch, memory, long operations. Measurements only.', checks: ['Cold start to a working screen takes 2 seconds or less', 'Screens stay smooth with a lot of data'] },
  { stat: 'rel', gear: 'Banner', name: 'Release', text: 'Whether your work has reached your users.', checks: ['The released version has every important fix', 'You can roll back a bad release without losing data'] },
  { stat: 'arc', gear: 'Belt', name: 'Architecture', text: 'Whether it all holds together after many edits.', checks: ['The program’s structure is written down, and the description matches the code', 'Every kind of data has one owner'] },
  { stat: 'stk', gear: 'Pauldrons', name: 'Stack', text: 'Libraries rust even if you never touch them.', checks: ['No abandoned libraries', 'Dependency licenses let you sell the product'] },
  { stat: 'agt', gear: 'Companion', name: 'Agents', text: 'Whether your AI agent knows the project’s rules.', checks: ['The agent gets the project rules at the start of every chat', 'Dangerous actions are blocked by settings, not by words'] },
  { stat: 'prt', gear: 'Satchel', name: 'Portability', text: 'Whether it will run on someone else’s computer.', checks: ['No paths from the author’s computer in the code', 'Data and settings can move to another computer'] },
  { stat: 'ai', gear: 'Lantern', name: 'AI', text: 'Whether the model inside your product can be trusted. No model, no score.', checks: ['Outside text can’t give the model orders', 'A command measures answer quality, and the latest run met its target'] },
  { stat: 'use', gear: 'Sword', name: 'Value', text: 'Whether anyone but the author needs it.', checks: ['People come back to the product', 'There is a reason to pick it over the alternatives'] },
];

const asks: Ask[] = [
  { stat: 'sec', wound: true, q: 'Are the code and git history free of keys and passwords?', hint: 'Proof: output of a secret scanner run over the full history', fix: 'Scan the code and git history for secrets', task: 'Check the current code and the full git history for keys, tokens and passwords. Do not print the values: give only the type of secret, the file and the commit. For each one, tell me what to revoke and how to remove it. Show me the list first and change nothing without my approval.' },
  { stat: 'arm', wound: true, q: 'If the program is killed mid-save, is the data safe?', hint: 'Proof: notes from when you killed it and opened it again', fix: 'Check that a sudden crash loses no data', task: 'Find the places where the program writes user data. For each one, work out what is left if the process is killed in the middle of the write. Reproduce it in a test on temporary data, fix any loss, and show the test output before and after.' },
  { stat: 'tst', wound: false, q: 'Would your tests fail if a calculation or condition broke?', hint: 'Proof: you broke it on purpose and saw a red test', fix: 'Check whether the tests notice a break', task: 'Make a separate copy of the project. In it, introduce 12 small bugs one at a time in the most important places: a condition, a calculation, an input check. After each one, run the tests and restore the code. Show a table with the bug, the file and the test that caught it. Suggest tests for the bugs nothing caught.' },
  { stat: 'ui', wound: false, q: 'Can a new person get to a first result without your hints?', hint: 'Proof: you watched someone do it', fix: 'Walk a new user to a first result', task: 'Run the program with empty data and follow a new user’s path to the first useful result. Write down each step and every point where it is unclear what to do next. Fix the biggest obstacle, then walk the path again.' },
  { stat: 'rel', wound: false, q: 'Do your users already have every important fix you made?', hint: 'Proof: the released version number and its commit', fix: 'Compare the released version with the code', task: 'Compare the latest released version with the current code. List the fixes users do not have yet, most important first. Tell me what stands in the way of releasing them now. Do not release anything yourself.' },
  { stat: 'sp', wound: false, q: 'Have you timed the launch, and do you know the number?', hint: 'Proof: a time in seconds, newer than your latest changes', fix: 'Time a cold start', task: 'Measure the program’s cold start to a working screen. Run it five times and show every number and the median. If it takes more than two seconds, find where the time goes and suggest the single most worthwhile fix.' },
  { stat: 'stk', wound: false, q: 'Are none of your libraries abandoned?', hint: 'Proof: the latest release date of each main library', fix: 'Find abandoned libraries', task: 'For each direct dependency, find the date of its latest release and any sign the project is abandoned: archived, a warning in its description, no releases for over two years. Show a table. For abandoned ones, suggest a maintained replacement and estimate how much code would change. Change nothing without my approval.' },
  { stat: 'arc', wound: false, q: 'If new code crosses the borders between parts of the program, will you know?', hint: 'Proof: a test or linter rule that turns red', fix: 'Add a check for the borders between parts', task: 'Describe the parts the program consists of and which part may use which. Find the places that already break this. Add one check, a test or a linter rule, that fails when a border is crossed, and show that it works: cross a border on purpose, then restore the code. Do not restructure the code itself yet.' },
  { stat: 'agt', wound: false, q: 'Does your agent know which command checks its work?', hint: 'Proof: a line in CLAUDE.md or AGENTS.md', fix: 'Tell the agent which command checks its work', task: 'Read CLAUDE.md or AGENTS.md. Check that it names one command for verifying work, and that the command runs. If there is none, find a suitable one in the project, run it and add the line. Also remove any paths and commands that no longer exist.' },
  { stat: 'prt', wound: false, q: 'Has it been run on a computer other than yours?', hint: 'Proof: where, when and by whom', fix: 'Run the program on someone else’s computer', task: 'Find paths, names and settings in the code that exist only on my computer. List everything that must be installed to run the program from scratch. Fix what should not be there and write a short check for a clean machine.' },
  { stat: 'ai', wound: true, q: 'Is the AI inside your product safe from orders hidden in outside text?', hint: 'Proof: a test with a harmful instruction in the text. No AI inside also counts as “yes”', fix: 'Check that outside text can’t steer the model', task: 'Find every place where outside text goes into a model request: files, emails, web pages, messages. For each one, say whether it is kept apart from the instructions and what the model can do on its own. Write a test with a harmful instruction inside the text. Block dangerous actions with a check in the code, not with a request in the prompt. Show the test output before and after.' },
  { stat: 'use', wound: false, q: 'Did five people other than you use it in the last month?', hint: 'Proof: a log, analytics, or five people you can name', fix: 'Get the product to five people', task: 'Help me get the product to its first five people. From the code and description, say who needs it and what job it does for them. Find what would stop a new person from installing it alone and suggest fixes. Write a short message I can offer it with, and three questions to ask after the first week. Do not send anything to anyone yourself.' },
];

const strikes: Strike[] = [
  { text: 'The discount is applied twice', by: 'discount applies once' },
  { text: 'A charge on the 31st vanishes in a short month', by: null },
  { text: 'A cancelled subscription keeps charging', by: 'cancelling stops charges' },
  { text: 'A subscription saves without a name', by: 'name is required' },
  { text: 'Cents disappear on every recalculation', by: null },
  { text: 'You can open someone else’s record by its number', by: null },
  { text: 'A double click creates two subscriptions', by: 'resubmitting does not duplicate' },
  { text: 'The reminder arrives a day late', by: 'reminder comes the day before' },
  { text: 'Deleting removes the next record too', by: 'deletes only the selected one' },
  { text: 'A damaged backup loads as if it were whole', by: null },
  { text: 'Yesterday’s exchange rate is used', by: null },
  { text: 'A negative price is accepted', by: 'price is above zero' },
];

export const play: Play = {
  hero: {
    left: 'AI says it’s done.', right: 'Let’s check.',
    lead: 'ProductRPG is a Mac app that checks the products you build. It runs 73 checks, asks for proof behind every “yes”, and names the one thing to fix first. It helps most when AI wrote the code.',
    cta: 'Build your hero', ctaNote: 'Twelve questions, no sign-up. Your answers stay in the browser.',
    status: 'The app isn’t out yet', download: 'Download for Mac',
    lens: 'Proof’s lens', hintMouse: 'Move the lens over the hero', hintTouch: 'Drag the lens with your finger', found: (a, b) => `Cracks found: ${a}\u00a0of\u00a0${b}`, all: 'That’s all four. None of them show from the outside.',
    finds: [
      { stat: 'sec', name: 'Shield', text: 'The database key is sitting in the code' },
      { stat: 'arm', name: 'Armor', text: 'It closed mid-save, and the data was gone' },
      { stat: 'tst', name: 'Gauntlets', text: 'The tests are green and miss the break' },
      { stat: 'rel', name: 'Banner', text: 'The fix is ready, but no user has it' },
    ],
    alt: 'A fox in a knight’s armor. Without the lens the armor is whole. Under the lens you can see cracks.',
  },
  gear: {
    title: '73 checks you can wear', intro: 'Each area has its own piece of gear and its own checks. The more you prove, the stronger the piece.',
    slider: 'Drag the level', level: (name, n) => `${name}: level ${n}\u00a0of\u00a010`, all: 'See all 73 checks', items: gear,
  },
  trial: {
    title: 'Twelve strikes', intro: 'Every test is green. Let’s put 12 bugs into a copy of the project and see how many the tests notice. Place your bet first.',
    demo: 'A practice fight: Piggy, a subscription tracker, is made up.', bet: 'How many strikes will the tests block?', start: 'Strike', again: 'Again', skip: 'Skip to the result',
    waiting: 'Pick a number', blocked: 'Blocked', missed: 'Got through', by: (t) => `caught by the test “${t}”`, nobody: 'no test noticed',
    result: (b, n) => `Blocked ${b}\u00a0of\u00a0${n}`, exact: 'Your bet was exact. Five bugs still walked past green tests.', over: (bet) => `You bet ${bet}. The tests are green, and five bugs walked past.`, under: (bet) => `You bet ${bet}, so the tests beat your guess. Five bugs still walked past.`,
    more: 'Try this on your own tests', strikes, log: 'The fight', alt: 'A bear in armor blocking arrows',
  },
  build: {
    title: 'What can your hero do?', intro: 'Twelve questions about your product. Only what you can show counts.',
    name: 'Product name', nameHint: 'optional', start: 'Start', noscript: 'Turn on JavaScript to build a hero. The questions are also covered in the list of checks.',
    options: { proof: 'Yes, I can show it', word: 'Yes, take my word', no: 'No', unknown: 'I don’t know' },
    step: (a, b) => `Question ${a}\u00a0of\u00a0${b}`, back: 'Back', beast: 'Animal', color: 'Color',
    beasts: { fox: 'Fox', owl: 'Owl', bear: 'Bear', hare: 'Hare', deer: 'Deer', raccoon: 'Raccoon', imp: 'Imp' },
    hues: { violet: 'Violet', blue: 'Blue', teal: 'Teal', green: 'Green', red: 'Red', pink: 'Pink', orange: 'Orange', yellow: 'Mustard' },
    result: (n, all) => `Proven: ${n}\u00a0of\u00a0${all}`, yours: 'Your hero', shared: 'Someone sent you their hero', buildOwn: 'Build your own',
    first: 'Fix this first', task: 'Task for Claude Code', copy: 'Copy the task', copied: 'Copied', copyFail: 'Couldn’t copy. Select the text by hand.',
    share: 'Copy the link', edit: 'Change the last answer', trust: 'The answers are the author’s own word.', image: 'Download the picture', imageFail: 'Couldn’t make the picture. The link works.', again: 'Start over', linkNote: 'Your answers are stored in the link itself. We never receive them.',
    tally: { word: 'taken on trust', no: 'no', unknown: 'don’t know' }, perfect: 'Nothing to fix. Ask someone else to check your proof.',
    rough: 'This is a rough guess from one question per area. A crack appears only where a “no” could hurt a user. The app asks more and finds the answers itself.',
    remarks: { proof: 'I see it. That counts', word: 'I believe you. It doesn’t count', no: 'No. I’ll add it to the tasks', wound: 'There’s a crack here. Start with it', unknown: 'I’ll write it down: not checked' }, asks,
    alt: 'Your hero: the gear changes with your answers',
  },
  self: {
    title: 'He checked this page too', intro: 'Your browser worked out the first four answers just now.',
    level: (n) => `Page level: ${n}\u00a0of\u00a010`, counting: 'counting', yes: 'yes', no: 'no', unknown: 'not checked',
    rows: {
      foreign: { q: 'Loads nothing from other servers', a: (n) => `Outside requests: ${n}` },
      weight: { q: 'Weighs less than 500 KB', a: (n) => `${n} KB uncompressed` },
      paint: { q: 'Appears in under 2 seconds', a: (s) => `For you: ${s} s` },
      cookies: { q: 'Leaves nothing in your browser', a: (n) => `Cookies and stored items: ${n}` },
    },
    noData: 'The browser gave no measurement',
    fixed: [
      { q: 'Russian and English have the same content', a: 'A project test compares them', v: 'yes' },
      { q: 'All text except the games shows without scripts', a: 'A project test checks it', v: 'yes' },
      { q: 'You can download the app', a: 'It isn’t out yet', v: 'no' },
      { q: 'The price is stated', a: 'Not decided yet', v: 'no' },
      { q: 'There are customer reviews', a: 'There are no customers yet', v: 'no' },
      { q: 'Works well with a screen reader', a: 'Nobody has tried it live', v: 'unknown' },
    ],
    end: 'If it said ten out of ten, you wouldn’t believe it.',
  },
};
