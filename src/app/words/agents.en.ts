import type { Grade } from '../../core/grade.ts';
import type { Same } from '../../lang/index.ts';
import type { agents as ru } from './agents.ru.ts';

const GRADES: Record<Grade, string> = { top: 'excellent', good: 'good', fair: 'fair', weak: 'weak', few: 'not enough data' };
const BY_HAND = 'ProductRPG decides whether the work counts: when you finish, the person will click “Check the work” there.';
const HUMAN = 'ask the person to click “Check the work” in ProductRPG';

export const agents: Same<typeof ru> = {
  verdicts: { yes: 'yes', almost: 'almost', no: 'no', unknown: 'unknown', na: 'n/a' },
  causes: {
    said: 'the person decided so', form: 'the owner’s form changed', proved: 'the check proved the earlier answer', rules: 'the conditions of the check changed', cut: 'the check was removed', strict: 'the check became stricter', search: 'exceptions were looked for for the first time', trial: 'shown by the trial',
    rank: 'the severity of the findings became known', code: 'the related code changed', split: 'the runs of the model disagreed', missed: 'something missed before was found', judge: 'another model answered', again: 'the model answered differently, the place itself did not change', lost: 'there was not enough data', learned: 'data became available', data: 'recalculated from new data', unsure: 'the exact reason is unknown',
  },
  phases: { look: 'looking at what changed', read: 'reading the code', count: 'working out the answer from the files', test: 'running the tests', hunt: 'looking for exceptions', second: 'getting a second opinion' },
  faults: {
    format: 'the checking model twice answered in the wrong form', timeout: 'the checking model did not answer in time', failed: 'the checking model did not finish its answer', limit: 'the checking model ran out of its limit, try again later',
    login: 'the judge needs a sign-in, the person does it in ProductRPG', missing: 'the judge is no longer on this Mac, the person will choose another one in ProductRPG', old: 'the judge needs an update, the person will do it', setup: 'the service did not accept the chosen model, the person will choose another one in ProductRPG',
    unqueued: 'the submission was removed from the queue before it was checked',
    stopped: 'the check was interrupted', closed: 'ProductRPG was closed in the middle of the check', other: 'something failed in ProductRPG itself, the person can see the details',
  },
  shelves: { critical: '. Critical', important: '. Important', rest: '' },
  check: (id, title) => `${id} “${title}”`,

  page: {
    past: (n) => `The last page is ${n}`,
    foot: (n, all) => `Page ${n} of ${all}.${n < all ? ` Next: page = ${n + 1}` : ''}`,
  },
  hero: {
    unstudied: 'not studied yet',
    off: (list) => `. The person chose not to level up: ${list}. Only their required checks count`,
    level: (grade, stage, l) => `${GRADES[grade]} for the stage “${stage}”, ${l.level === null ? '' : `level ${l.level} of 100 for what was checked, `}${l.checked}% checked, no answer: ${l.unknown}, wounds: ${l.wounds}. The checks the owner answers are not included, so the word and the level in ProductRPG may be different`,
    assessed: (day) => ` Last assessment: ${day}.`,
    waiting: (ids, top) => `The product is not released yet: ${ids} are waiting for the first release. In the level they count as not met, so for now it will not go above ${top}. There are no tasks for them.`,
    byOwner: (checks) => `The person confirms these, you do not need to do them: ${checks}. The code does not show the answer, chats are needed, and reading them is not allowed.`,
    byWord: (checks) => `Waiting for the person to answer an objection: ${checks}.`,
    moved: (day, lines) => `What moved the level, starting from the assessment on ${day}:\n${lines}`,
    noStat: (hero, stat, list) => `“${hero}” has no stat “${stat}”. It has: ${list}`,
    stats: (list) => `Stats, out of 10: ${list}.`, na: 'n/a', thin: 'too few answers', fresh: 'not assessed',
    clean: 'No answers below “yes”.',
    listed: (all, full) => `${all ? 'Answers of the checks' : 'Checks not passed yet'}${full ? '' : ', in short. For all the places in the code and where the judge looked, use the stat argument'}.`,
    waits: 'not applicable yet, waiting for the first release', wound: ', wound', uncommitted: ' (based on uncommitted work)',
  },
  ship: {
    now: 'Nothing critical is left, the product can be released: it pays to fix the rest later.',
    early: (checks) => `Nothing critical is left, but it is too early to release: required checks have no answer: ${checks}. The person starts the assessment in ProductRPG.`,
  },
  tasks: {
    none: 'there are no tasks.', unstudied: 'The hero has not been studied yet: the person starts the assessment in ProductRPG.', allDone: 'Everything that can be fixed in code already counts.',
    calm: 'there are no urgent tasks.', order: 'tasks in order, the first one matters most.', asides: ' Tasks marked “While you’re there” are not urgent: take them only if the person asked.',
    aside: '. While you’re there', inWork: (id) => `. Already in progress${id !== null ? `, number ${id}` : ''}`, wound: '. Wound', key: (key) => `. Key: ${key}`,
    take: 'Before your first edit, take the task: take_task with its key.', byHand: BY_HAND, brief: 'This is the short version: get_task gives all the places and says when the task is done.',
    gain: (stat, from, to) => `${stat} from ${from} to ${to}`, gains: (list) => `Will go up: ${list}`,
    noKey: (hero, keys) => `“${hero}” has no task with this key. ${keys ? `Keys: ${keys}` : 'The list is empty'}`,
  },
  state: {
    fault: (why) => `The last check failed, and not because of your work: ${why}. The attempt was not used up. `,
    apart: (key) => `This is a separate task: take_task with task = ${key}. `,
    tests: `This check has to run tests, so when you finish, ${HUMAN}.`, stopped: `The person stopped the check, and only the person can start it again: ${HUMAN}.`,
    faults: (n) => `The check has already failed ${n} times in a row: ${HUMAN}, another model can be chosen there.`, spent: (n) => `Agents have already submitted this task ${n} times, no more are allowed: ${HUMAN}.`,
    queued: (n) => `The work is waiting to be checked, number ${n} in the queue. The code will be checked as it was when you submitted it. The result is not ready yet, ask again with wait.`,
    checking: (phase) => `The work is being checked${phase !== null ? `: right now the check is ${phase}` : ''}. The result is not ready yet, ask again with wait.`,
    accepted: (others) => `The work is accepted: all the places from the task are fixed. The check is not a “yes” yet: other violations were found, places: ${others}.`,
    done: (byUser) => `Counted${byUser ? ' by the person' : ''}.`, now: (hero, level) => `Now “${hero}” is: ${level}.`,
    failed: 'Does not count yet.', again: (left) => `Fix it and submit again: submit_task. Attempts left for agents: ${left}.`,
    unfinished: 'The last check did not finish, the person can see the reason in ProductRPG. ', submit: 'When you finish, submit the work: submit_task.',
  },
  findings: {
    pending: '. You objected, the person has not answered yet', refused: '. The person decided: fix it', whole: 'the whole answer', place: (what, at) => `${what} (${at})`,
    taken: (n) => `the person accepted ${n} of the earlier findings, they do not need fixing`,
    keys: 'Keys of the findings. If one is intended, is wrong, or only a person can close it, use dispute_finding with its key:',
  },
  task: {
    begin: 'Before you edit, it is better to ask the person to start this task in ProductRPG: the app will remember what was where. ', take: 'Before your first edit, take the task: take_task.',
    number: (title, id) => `${title}. Task number: ${id}.`,
  },
  who: {
    nobody: 'There is no ProductRPG hero in the folder you are working in. The person can add this product to ProductRPG or let agents see all heroes: “Settings → Agents”', empty: 'There are no heroes in ProductRPG yet',
    name: (list) => `Name a hero: ${list}`, twins: (ids) => `Several heroes have this name. Give the number: ${ids}`, unknown: (list) => `There is no hero with this name among those available to you. There are: ${list}`,
    heroes: 'ProductRPG heroes:', line: (hero, id, level) => `- ${hero}, number ${id}: ${level}`, here: '. You are working in its folder', stranger: 'Unknown agent',
  },
  objected: (check) => `The objection is recorded, the person will see it in ProductRPG. Until they answer, the finding stands, and a task with the check ${check} cannot be submitted. get_task will show the decision.`,
  submitted: (id) => `The work is accepted for checking. The result will be ready in a few minutes: get_task with task = ${id} and wait = true. `, place: (n) => `It is number ${n} in the queue. `,
  byBuild: 'This check also looks at the finished build: do not change it until the result is ready.', byCode: 'The code has already been copied: you can keep working and submit the next task.',
  noTool: 'There is no such tool', crowded: (most) => `Too many connections to ProductRPG: no more than ${most}. Close the chats you do not need and try again`,
  folder: { own: (hero) => `<folder of “${hero}”>`, other: '<folder of another product>' },
  shut: { denied: 'no permission to write to the data folder', full: 'the disk is full', readOnly: 'the data folder is read-only' },
};
