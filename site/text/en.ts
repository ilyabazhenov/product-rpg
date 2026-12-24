import { play } from './en.play.ts';
import type { Copy } from './ru.ts';

export const en: Copy = {
  ...play,
  lang: 'en', locale: 'en_US', other: 'Русский', otherShort: 'RU',
  skip: 'Skip to content',
  nav: { label: 'Sections', checks: 'The 74 checks', tests: 'Testing your tests', how: 'How it works', faq: 'Questions', repo: 'GitHub', home: 'ProductRPG home' },
  meta: {
    home: { title: 'ProductRPG — proof-based checks for AI-built apps', description: 'A Mac app that audits the products you build, with AI or without. It runs 74 checks, asks for proof behind every “yes”, and tells you what to fix first.' },
    checks: { title: 'Production readiness checklist for vibe-coded apps: 74 checks', description: 'A 74-point checklist for AI-built apps: security, reliability, tests, speed, release and seven more areas. Dangerous items are marked, and each area says what counts as proof.' },
    tests: { title: 'Do AI-written tests catch bugs? Find out in 12 strikes', description: 'Green tests can check nothing at all. How to find out with mutation testing: 12 deliberate bugs, a code example and a ready-made task for Claude Code.' },
  },
  cuts: {
    title: 'Proof struck out everything here he couldn’t verify',
    intro: 'Proof is an old badger, an armorer and the voice of the app. He doesn’t flatter or frighten, and he counts only what he has seen for himself. He read this page too.',
    items: [
      { out: 'Trusted by thousands of teams', now: 'The first version is only just out. No reviews yet.' },
      { out: 'Revolutionary AI audit', now: '74 checks. A “yes” is a line of code, a log or a measurement. We ask you about users and sales, and say so.' },
      { out: 'Instant results', now: 'Trial assessments of seven of the twelve areas took 27 to 32 minutes.' },
      { out: 'Guaranteed security', now: 'We report what we can prove. For the rest we say “Not checked”.' },
    ],
    was: 'Before', became: 'After',
  },
  how: {
    title: 'From “seems to work” to your first fix',
    alt: 'The ProductRPG window with a hero for a voice recorder app', open: 'Open the screenshot full size',
    caption: 'The app with a made-up voice recorder. Each piece of gear stands for one side of the product, and a crack marks a dangerous problem. The interface is in Russian for now.',
    steps: [
      { h: 'Pick a project', p: 'A folder on your Mac or a GitHub repository. The app reads a snapshot and never changes your code.' },
      { h: 'See the weak spots', p: 'In about half an hour you see what is proven, what is broken and what couldn’t be checked.' },
      { h: 'Fix the one that matters most', p: 'A ready-made task opens in Claude Code, or you copy it into another agent. A fresh check shows whether the fix worked.' },
    ],
    limits: 'Websites, extensions, bots, libraries, slide decks and research have their own checks. You choose who the product is for — yourself, a small circle or everyone — and the app picks the checks to match.',
  },
  versus: {
    title: 'Why not just ask Claude to “check my project”?',
    intro: 'A model reads the project here too: Claude Code, Codex or another one you choose. The difference is how its answers are checked and what you get at the end.',
    label: 'Comparison', chat: 'Asking in a chat', app: 'ProductRPG',
    rows: [
      { what: 'What to check', chat: 'Decides afresh every time', app: '74 fixed checks, so you can compare results' },
      { what: 'An “all good” answer', chat: 'You have to take its word', app: 'The program looks for the line the model pointed to' },
      { what: 'After a fix', chat: 'The chat judges its own work', app: 'A fresh run checks it without seeing the chat that made the fix' },
      { what: 'What to do next', chat: 'A list you have to sort out', app: 'One task, starting with whatever could hurt your users' },
    ],
  },
  run: {
    title: 'Try the early version',
    text: 'There is no ready-made build yet, but you can already run the app from source. You need a Mac with Apple silicon, Node.js 24, and Claude Code, Codex or your own API key.',
    cta: 'How to run it', code: 'Code on GitHub',
  },
  proof: {
    title: 'Taking your word for it doesn’t count',
    intro: 'A model reads the project, but the program sets the level. It opens the file itself and looks for the line the model pointed to.',
    rows: [
      { face: 'proven', says: 'Tokens are kept in the Keychain', where: 'src/auth/keychain.ts:41', program: 'Opened the file. The line is there.', verdict: 'Counted' },
      { face: 'wound', says: 'The update’s signature is verified', where: 'src/update/install.ts:88', program: 'Opened the file. No such line.', verdict: 'Rejected' },
      { face: 'unknown', says: 'Memory doesn’t grow over time', where: 'no measurement', program: 'Nothing to compare with.', verdict: 'Not checked' },
    ],
    example: 'An example: the files are made up, the rules are real.', model: 'The model says', check: 'The program checks',
    stat: '<b>48%</b> of developers trust AI output when they can easily verify it. For important work decisions, <b>6.6%</b> do.',
    source: 'Stack Overflow 2026 survey, 14,304 answers to this question',
  },
  quest: {
    title: '74 checks. One task.', intro: 'Nobody fixes a long list of problems. So the app names one job, starting with whatever could hurt your users.',
    legend: { yes: 'proven', almost: 'almost', no: 'no', unknown: 'not checked', wound: 'wound' },
    gridAlt: '74 cells, one per check, in twelve areas. One cell is red, a wound in security.',
    label: 'Next task', name: 'Remove secrets from the code and history', why: 'Anyone with the repository can see the database key.', gain: 'Security 6 → 7',
    steps: ['The task opens in Claude Code. You press Send.', 'The chat does the fixing. ProductRPG never changes your code.', 'A fresh run checks the work. A chat can’t approve itself.', 'The proof is there, so the level goes up.'],
    stepsTitle: 'What happens next', sample: 'Sample card',
  },
  faq: {
    title: 'Questions',
    items: [
      { q: 'Does it change my code?', a: 'No. It reads a snapshot of the project, and the twelve strikes land in a separate copy. GitHub access is read-only. Your tests run only with your consent, but keep in mind that the tests themselves may use the network and your home folder.' },
      { q: 'Where does my code go?', a: 'The code is read by the checker you choose, either Claude Code (Anthropic) or Codex (OpenAI) through your login, or a model over an API, such as DeepSeek, through your key. If the model runs on your Mac, the code doesn’t leave it for the check. The app asks for consent before the first read, separately for each service. Your key is stored encrypted on your Mac and sent only to its own service. The checker sees the project’s Claude Code chats only if you allow it. You enter how many people use your product and pay for it yourself: the checker never sees those numbers, and answers based on them are marked as your word. If you turn on access for agents, an agent gets the hero’s level, answers and tasks with short quotes from your code, plus a retelling of your chats if you allowed reading them, and so does the service it runs on. Access is off by default. ProductRPG has no server of its own: heroes and answers stay on your Mac. If version checks are on, library names and versions go to osv.dev and npm, support dates for platforms such as Electron, Node.js, Python and Django are read from endoflife.date, and the app opens the addresses found in your project’s files to see whether they respond. GitHub repositories are read through your own gh program.' },
      { q: 'What do I need to run it?', a: 'A Mac with Apple silicon and macOS 13 or later, and a checker of your choice. It can be Claude Code or Codex, installed and signed in with your account: an assessment uses its limits. Or it can be a model over an API with your own key: DeepSeek, OpenRouter, OpenAI and other services compatible with the OpenAI API. You pay the service for its answers. The model has to support tool calls, and the app checks that when you connect it. The app runs your own Claude Code or Codex and never sees the login itself. The providers’ terms don’t address this exact case, and for automated work they recommend an API key. The app’s interface is in Russian for now.' },
      { q: 'Which products can it check?', a: 'Apps, websites, extensions, bots, libraries, slide decks and research. Each kind has its own set, so nobody asks a bot about its icon or a deck about its tests. For slides and documents it reads .pptx, .docx and text, but not PDF, Keynote or pictures yet.' },
      { q: 'Do I need to understand code?', a: 'No. Every answer is in plain words, and the task is ready to send to Claude Code. You decide what to fix.' },
      { q: 'What does it cost?', a: 'Version 0.1.0 is free to download. Later versions have no price yet, so you won’t find one here either. You pay the model’s provider for its work, through your subscription or your key.' },
    ],
  },
  end: { title: 'Levels are proven, not given.', rights: 'ProductRPG', proofAlt: 'Proof, a badger with a lens', updated: 'Updated', mail: 'Write to us', report: 'Report a problem' },
  checks: {
    title: '74 checks before you ship', lead: 'A production readiness checklist for any app, especially one built with AI. ProductRPG sets its levels with the same list. Take it and go through it yourself: for every “yes”, ask yourself to show the proof.',
    weight: 'weight', rulesTitle: 'How to score', rules: ['An area’s level runs from 0 to 10: the proven share of what you have checked, by weight.', 'Each item shows its weight. 3: a “no” hurts people, data or money. 2: users notice. 1: mostly makes development easier.', '“Almost” counts as half: no more than three exceptions, each one named and none dangerous.', '“I don’t know” doesn’t change the level: only what you have checked counts. If more than half are unknown, there is no level yet.', 'A plan, a code comment or the words “all done” are not proof.'],
    danger: 'dangerous', only: 'Show only the dangerous ones', onlyNote: (n) => `${n} items where a “no” means a user could get hurt right now`, prove: 'What counts as proof', toc: 'Twelve areas',
    how: {
      sec: 'Output of a secret scanner and a dependency audit, or the line of code that checks the input or signature. Compare the privacy policy with the code, not the other way round.', arm: 'Notes from a live run: you killed the process, cut the network, opened old data. The notes must be newer than the last change to that code.',
      tst: 'Running them. Break the code on purpose and see which test turns red. There is more on the page about testing your tests.', ui: 'Notes or screenshots of a live run after the latest screen changes. Contrast is easy to measure yourself.',
      sp: 'Only a number: the command, the result, the date. “Feels fast” means “I don’t know”.', rel: 'The number and commit of the version your users have now. What sits in the main branch is not released yet.',
      arc: 'A test or a linter rule that turns red when a border is crossed. Compare the written description with the actual folders.', stk: 'The lock file, and the date of each library’s latest release.',
      agt: 'Lines in CLAUDE.md or AGENTS.md. Run every command they mention: the outdated ones show up at once.', prt: 'Running it on another computer. Search the code for the name of your home folder.',
      ai: 'A number: how many answers from a set of examples are right. And a test where someone else’s text hides an instruction. No model in the product? Skip this area.', use: 'Records of real people: logs, payments, emails, each number with a date. A feeling that people need it means “I don’t know”.',
    },
    ctaTitle: '74 items by hand takes a while', ctaText: 'Start with twelve questions, one per area. You’ll end up with a first job and a ready-made task.',
  },
  tests: {
    title: 'The tests are green. Would they notice a bug?',
    lead: 'An agent writes tests quickly, and they pass. That doesn’t mean they catch anything. There is one way to find out: break the code on purpose.',
    parts: [
      { h: 'What a test that catches nothing looks like', p: ['A function works out a discounted price. The test calls it, the line is covered, and the report says 100%.'], code: "test('applies the discount', () => {\n  const price = withDiscount(1000, 20);\n  expect(price).toBeDefined();\n});", after: ['Change the minus in the function to a plus. The price goes from 800 to 1200 and the test stays green: it checks that there is an answer, not that the answer is right. One line fixes it:'], code2: 'expect(price).toBe(800);' },
      { h: 'Why coverage won’t show you this', p: ['Coverage tells you which lines ran. It can’t tell you whether anyone checked the result. The authors of the MutGen study describe test suites with 100% coverage that catch 4% of deliberate bugs.'], source: { text: 'MutGen, arXiv 2506.02954', url: 'https://arxiv.org/abs/2506.02954' } },
      { h: 'Mutation testing in plain words', p: ['You put a small bug, called a mutant, into the code and run the tests. If they turn red, the strike is blocked. If they stay green, you have found a spot nobody is guarding.', 'The usual tools, such as Stryker for JavaScript or PIT for Java, go through hundreds of mutants. That is thorough but slow, and many mutants mean nothing to a user.'] },
      { h: 'Why twelve strikes', p: ['ProductRPG asks a model for bugs that would hurt a user: a wrong total, someone else’s record, lost data. Twelve of them fit in one run and give you a list you can read to the end.', 'Before the fight, the tests run three times on the intact code. Any that fail at random sit out. Bugs that stop the project from building are replaced. All of it happens in a copy.'] },
      { h: 'Try it yourself today', p: ['Copy this task into Claude Code or another agent. It asks the agent to work in a separate copy of the project.'], task: true },
    ],
    ctaTitle: 'How many would yours block?', ctaText: 'Play the practice fight on the home page: twelve strikes, one bet.', cta: 'To the fight',
  },
  notFound: { title: 'Nothing here. I won’t lie to you', text: 'This page doesn’t exist.', back: 'Go home' },
};
