import type { Same } from '../../lang/index.ts';
import { plural } from '../../facts/types.ts';
import type { ru } from './ru.ts';

const HUMAN = 'Ask the person to click “Check the work” in ProductRPG';
const day = (iso: string): string => new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const errors = (n: number): string => plural(n, 'error', 'errors');

export const en: Same<typeof ru> = {
  form: { shape: 'The model’s answer is not in the expected form', run: 'The answer has the wrong assessment number', check: 'The answer has an unknown check number', picks: 'The answer has no number from the list' },
  common: {
    noHero: 'This hero no longer exists', loading: 'Please wait, the project is still loading', busy: 'This hero is busy now: wait until it finishes or stop it',
    noRunner: 'This connection was removed. Choose who will check now', notReady: (name) => `${name} is not ready`, consent: (hero, who, github) => `Your consent is needed: the code of “${hero}”${github ? ' and its data on GitHub' : ''} will be read by ${who}. You can give it in a new assessment`,
    noSources: 'The hero has no sources', snapshot: 'Preparing a snapshot of the project', looking: 'Looking at what changed',
  },
  accept: {
    gone: 'This finding no longer exists', why: 'Write why this finding does not need fixing', sealed: 'This line has a secret, so the finding cannot be accepted. You can disagree with the whole answer',
    full: (n) => `There are already ${n} accepted findings: put back the ones you don’t need`,
    stale: 'This finding no longer exists, get the current task text: get_task', byUser: 'The person answered this check, and their word is final',
    byProgram: 'The program worked out this answer itself, from facts: you can object only to what the judge model said', minor: 'This is minor: it does not need fixing, so there is nothing to object to',
    keys: (list) => `Object to separate findings, their keys are in get_task: ${list}`, sealedAgent: 'This line has a secret: the finding cannot be accepted, remove the secret from the code',
    pending: 'There is already an objection to this, and the person has not answered yet', decided: 'The person decided it must be fixed. You cannot object to this again', whyAgent: 'Write in why the reason this does not need fixing',
    many: (n) => `${plural(n, 'objection is', 'objections are')} already waiting for the person, no more are accepted`, noObjection: 'This objection no longer exists', own: 'Choose your answer in “Disagree”',
  },
  api: {
    badKey: 'The key has extra characters: copy it again', gone: 'This connection no longer exists', busy: 'This model is working now: wait until it finishes or stop it',
    blind: (model) => `${model} answers but could not read the test file. It won’t work for an assessment, choose another one`, late: (model) => `${model} did not answer in three minutes`,
    keychain: 'The Mac keychain did not answer. Allow access and try again', model: 'Choose a model', key: 'Paste the key',
  },
  apply: { trifles: 'Only minor things are left, they don’t need fixing' },
  assess: { twice: 'The judge answered in the wrong form twice' },
  download: {
    loading: (repo) => `Loading ${repo}`, old: (why, at) => `${why}. Studying the version downloaded on ${day(at)}`,
    here: 'This repository is already in a folder', taken: (path) => `The folder ${path} already exists. Choose another place`, saving: (repo, to) => `Downloading ${repo} to ${to}`, nothing: 'There is no interrupted download anymore',
  },
  engine: {
    moved: 'The hero’s sources changed', assessed: 'An assessment started: its answers are newer than the submitted work', retyped: 'The hero’s type was changed', restaged: 'Who the hero is for was changed', repicked: 'What the hero levels up was changed', removed: 'The hero was removed',
    forbidden: 'Agents are no longer allowed to submit work', unqueued: 'You removed the work from the queue', closed: 'The check was stopped: the app was closed',
    appClosed: 'the app was closed', heroRemoved: 'the hero was removed',
    noGh: 'Install gh (brew install gh) and sign in: gh auth login', ghLogin: 'Run this command in the terminal: gh auth login', offline: 'No connection to GitHub',
    noSource: 'The hero has no such source', lastSource: 'The hero must keep at least one source', onlyRepo: 'You can choose a branch only for a GitHub repository', noBranch: (name) => `The repository has no branch “${name}”`,
    notRemoved: (why) => `The hero was not removed. ${why}`, noFile: 'Could not restore the hero: its file is missing', nothingLeft: 'There is nothing to continue',
    nothingBack: 'There is nothing to undo: since then the hero was assessed or got a different set of checks', byForm: 'This answer follows from what you entered: change that instead', cannot: 'You cannot dispute this answer', why: 'Write why the answer is different',
    noFolder: 'The hero has no code folder',
  },
  fight: {
    noFolder: 'The hero has no code folder', noConsent: (command) => `The copy being checked has no libraries, and you have not allowed installing them. Run this command in it yourself: ${command}. Then check again`,
    noLibraries: (command, said) => `The libraries did not install in the copy. Run this command in the project folder: ${command}. Fix the error and start again. The installer said: ${said}`,
    seconds: (n) => `${n} s`, minutes: (n) => `${n} min`, more: (n) => ` and ${n} more`, none: 'none',
    thrice: (command) => `${command}, three times`,
    runs: (total, broken, flaky, once) => `tests: ${total}; always fail: ${broken}; fail now and then: ${flaky}; one run: ${once}`,
    noTests: 'The project has no tests', broken: (list) => `These tests always fail: ${list}`, flaky: (list) => `These tests fail now and then: ${list}`,
    noTypes: 'All tests passed, but the type check did not start', passed: (n, types) => `All tests passed: ${n}${types ? ', no type errors' : ''}`,
    lostTypes: 'Could not find how to check types, although the type check found errors before',
    how: 'deliberate errors in a copy of the project, one at a time', seen: (what, file) => `caught: ${what} (${file})`, unseen: (what, file) => `NOT caught: ${what} (${file})`,
    held: (n, of) => `The tests caught ${n} of ${errors(of)}`, pierced: (n, of) => `The tests did not catch ${n} of ${errors(of)}, no more than two may be missed`, short: (n, of) => `Only ${n} of ${plural(of, 'attack', 'attacks')} could be carried out`,
    typeless: 'Products of this type have no tests: there is nothing to try', bet: 'The bet is from 0 to 12', command: 'Enter the test command on one line',
    already: (list) => `The tests fail even without our errors: ${list}`, first: 'Run a trial first', alone: (list) => `The tests fail even without the error: ${list}`,
    moved: (why) => `${why}: the code has changed since then. Run a new trial`, needsTrial: 'Running the tests is what confirms this check. Run a trial first',
    onlyMissed: 'You can dispute only an attack that got through in the latest trial', disputed: 'You decided that this error changes nothing for the user', goOn: 'Finishing the replacement of the disputed attack: the app closed before it was done',
  },
  focus: { picking: 'Choosing what to fix first', noConsent: 'This judge has no consent to read the code' },
  goal: {
    place: (what, at) => `${what}: ${at}`, more: (n) => ` and ${n} more`,
    aside: (list) => `Appeared with the fix but does not block the quest: ${list}.`, fixed: (n, of) => `Places from the quest fixed: ${n} of ${of}.`, small: (n) => `Turned out to be minor, no need to fix: ${n}.`,
    left: (list) => `Still left: ${list}.`, came: (list) => `Appeared with the fix: ${list}.`, others: (n) => `Other problems that were there before do not block the quest: ${n}.`,
  },
  material: { torn: 'The copied code is incomplete. Make sure there is free disk space and start the check again', badId: 'Invalid source number', moved: (path) => `The folder ${path} no longer exists. Set a new one on the hero’s card`, empty: 'The project has no files to study' },
  people: {
    noFolder: 'There is no such folder', temporary: 'This is a temporary or shared folder, not a project', notLink: 'This is not a link to a GitHub repository. Example: github.com/owner/name', empty: 'The repository is empty: nothing to study yet', badSource: 'Invalid source',
    takenRepo: (name, hero) => `The repository ${name} already belongs to the hero “${hero}”. One product, one hero`, takenFolder: (name, hero) => `The folder ${name} already belongs to the hero “${hero}”. One product, one hero`,
    name: 'Give the hero a name', badLook: 'Invalid hero look', choose: 'Choose a folder or a repository', twice: 'The hero already has this source',
  },
  batch: {
    going: 'These quests are already being checked one by one', nothing: 'Nothing to check: nothing has changed since the last check', moved: 'While the code was being copied, the quests or sources changed. Look at the list again', over: 'Nothing to continue: this check is already finished or dismissed',
    stopped: 'You stopped the check',
  },
  queue: {
    human: HUMAN, byApi: 'by API',
    noJudge: (hero) => `The person has not chosen who checks “${hero}” yet. ${HUMAN}: they can choose the judge there`,
    noConsent: (name, hero) => `The person has not allowed the judge ${name} to read “${hero}” yet. ${HUMAN}: they can give consent there`,
    notReady: (name) => `The judge ${name} is not ready now. ${HUMAN}: the reason is shown there`,
    changed: 'The task has changed', forbidden: 'Agents are no longer allowed to submit work', moved: 'The hero’s folder was changed', silent: 'The judge is not answering now: the check before this one failed on it',
  },
  rank: {
    queued: 'First we will check the work that is waiting in line: it will change the list of findings', nothing: 'There is nothing to choose from', known: 'The severity of every finding is already known', noJudge: 'No one is chosen to check this hero: click “Check again”',
    spent: 'The promised requests have run out', partly: 'The model did not answer about every finding',
  },
  recheck: { kept: 'a separate check found this place safe but did not show why in the code', failed: 'Could not double-check the dangerous places: the model’s answer is not in the expected form. Check again' },
  refute: {
    dangers: ['running a command', 'database query', 'inserting markup or code', 'deleting a file', 'writing a file'], file: 'changed file',
    noAnswer: 'the model did not answer this question', badForm: 'the answer was not in the expected form', fault: 'a failure', silent: 'the model did not answer',
    failed: (why) => `Could not look for exceptions: ${why}. Check again`, mute: 'The model did not say whether the places from the quest are fixed. Check again',
  },
  reread: {
    none: 'There are no earlier answers, so the whole product has to be read', model: 'Another model answered last time, so the whole product has to be read',
    base: 'It is not known what to compare the code with, so the whole product has to be read', big: 'Too much has changed, so the whole product has to be read',
  },
  runs: { cut: 'The check was interrupted: the program was closed or the hero was removed', stopped: 'You stopped the check' },
  spend: {
    host: 'There is no such connection', model: 'It is not clear which model this price is for', price: 'The price is a number from 0 to 10,000 dollars per million tokens',
    many: (n) => `You can keep up to ${n} prices of your own. Remove one you do not need`,
  },
  study: {
    notFree: 'Could not answer without a judge: the code has changed', notSame: 'Could not answer without a judge: there is a new release, or the earlier evidence is gone', same: 'The code has not changed', untouched: 'The changes did not touch this',
    noConsent: 'The calculation could not answer this, and the judge is not allowed to read the product yet. Study the stat again', noSecond: 'The second opinion did not confirm its answer. Check again',
    unfinished: (why) => `The search for exceptions is not finished: ${why}`, answered: 'Every check has an answer', choose: 'Choose at least one stat', closed: 'The app was closed',
    counting: 'is counting again', reading: 'is reading the project', partly: 'The assessment is not finished', stopped: 'You stopped the assessment',
  },
  submit: {
    forbidden: 'The person has not allowed agents to take and submit tasks. You can still fix the code, and the person can take and submit the work themselves on the quest screen. The permission is in ProductRPG: “Settings → Agents → Submit work for checking”',
    pending: 'The person has to answer the objection first: until then the finding stands. Don’t submit yet, get_task will show the decision',
    byHuman: 'The person confirms this one: the code does not show the answer, chats are needed, and reading them is not allowed. There is nothing to fix here and no need to submit',
    unreleased: 'This task waits for the first release of the product: there is nothing to download, update or roll back yet. No need to submit',
    noTask: (hero) => `“${hero}” has no taken task with this number. take_task gives the number`, done: 'This task is already done', checking: 'This work is already being checked. get_task with wait gives the result',
    tests: `This check needs the tests to run, and the person confirms running tests in the window. ${HUMAN}`, stopped: `The person stopped the check of this task, and only they can start it again. ${HUMAN}`,
    runs: (n) => `Agents have already submitted this task ${plural(n, 'time', 'times')}, that is the limit. ${HUMAN}`, faults: (n) => `The check of this task failed ${plural(n, 'time', 'times')} in a row, and your work is not the reason. ${HUMAN}: another model can be chosen there`,
    day: (n) => `The limit is ${plural(n, 'check', 'checks')} from agents a day, and it is used up. ${HUMAN} or submit tomorrow`, queue: (n) => `${plural(n, 'piece of work is', 'pieces of work are')} already waiting to be checked, no more are accepted. Try again when at least one is finished: get_task with wait`,
    busy: (hero) => `“${hero}” is busy with other work in ProductRPG. Try again later`,
    place: (label) => `“${label}”`, noFolder: (hero) => `The folder of “${hero}” is not on this Mac now. ${HUMAN}`, twins: `Several places have this name. ${HUMAN}: it shows where everything is`,
    noPlace: (hero, list) => `“${hero}” has no such place. There are: ${list}`, touched: (list) => `Say in place where the work was done. Changes since the start of the task are seen here: ${list}`, choose: (list) => `Say in place where the work was done. The places are: ${list}`,
    same: 'Nothing in the code has changed since the last check, so the answer would be the same. Read in get_task what is left and fix it',
    idle: (label, judged) => `Nothing has changed in “${label}” since the start of the task${judged ? ', and the assessment was made on this same code' : ''}. If you worked somewhere else, name it in place`, changed: 'The task has changed, try again',
  },
  tasks: {
    gone: 'This quest no longer exists', closed: 'Tests already cover every place that got through. Run a new trial', unqueue: 'Remove the work from the queue first', stop: 'Stop the check first', nothingBack: 'There is nothing to undo', twin: 'The hero already has this quest',
    cut: (why) => `The check was stopped: ${why}`, attack: (title) => `Cover with a test: ${title}`, attackWhy: (file) => `The tests did not catch an error in ${file}`, noAttack: 'This attack is already blocked or does not exist', attackGone: 'This attack no longer exists',
    alone: 'There is no one to learn from yet: add a second hero', studyFirst: 'Study this hero first', unstudied: 'The other heroes are not studied yet', noTeachers: 'No hero is allowed to teach others. The permission is in the hero’s settings', learned: 'This hero can already do everything your other heroes can', noLesson: 'This lesson no longer exists',
    proved: 'The places from the quest are fixed. The level did not go up: the rest shows only in chats, and reading them is not allowed. Allow it or answer yourself.',
    draft: 'The person is editing the text of this task now. Ask them to start the task in ProductRPG: after that you can submit it', forbidden: 'The person has just stopped allowing agents to take tasks',
    wait: 'Wait until the check finishes or stop it', done: 'This quest is already done', download: 'Download the repository to a folder first: the quest opens there', moved: (path) => `The folder ${path} no longer exists. Set a new one`,
    pick: 'There is more than one quest, and changes are seen in several places. Choose where this one was done', start: 'Start the quest first', noCopy: 'This copy of the project no longer exists', judge: 'Choose a judge',
    loading: (work) => `Loading ${work.replace('#', ', branch ')}`,
    step: 'is looking at the work', missed: 'The tests missed this error again', failed: 'Could not check', calm: (why) => `Nothing dangerous is left, but the level has not gone up yet. ${why}`,
    stopped: 'You stopped the check', interrupted: 'The check was interrupted, start it again', returned: 'The agent got the attempt back',
  },
  usage: { noType: 'There is no such type', studied: 'The hero was already studied, so the type cannot be changed. Add the product again', noStage: 'There is no such stage', bad: 'Invalid data about users' },
  waits: { late: 'There was no answer for too long. Try again' },
  watch: {
    before: 'We will load it before the assessment', was: (path) => `Was here: ${path}`, empty: 'The project has no commits yet', copy: (name) => `copy ${name}`, pull: (n, branch) => `GitHub pull request #${n}: ${branch}`,
  },
  where: { facts: 'This is information the program collected for the assessment. The line you need is in the answer', gone: (file) => `The file ${file} is no longer in the project` },
};
