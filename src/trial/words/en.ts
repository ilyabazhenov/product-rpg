import type { Same } from '../../lang/index.ts';
import type { ru } from './ru.ts';

export const en: Same<typeof ru> = {
  tests: {
    slow: 'The tests did not finish in 20 minutes', dead: (said) => `The tests did not start: ${said}`, none: 'The command passed, but there is no sign of a single test',
    unknown: 'Could not find how the tests are run. Enter the command yourself', absent: 'No tests found in the project',
  },
  attack: {
    notCode: 'This is not the program’s code', noFile: 'The project has no such file', used: 'This place was already tested', noPlace: 'The file has no such place', twice: 'The file has more than one such place',
    late: 'Time ran out', broken: 'The program did not build', failed: 'The test command ended with an error', stopped: 'Stopped',
  },
  types: {
    built: (language) => `The ${language} build passed: the compiler checks the types`, unnamed: 'The project does not name a command for checking types', slow: 'The type check did not finish', clean: 'no errors',
  },
};
