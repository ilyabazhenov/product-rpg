import type { Same } from '../../lang/index.ts';
import type { ru } from './ru.ts';

export const en: Same<typeof ru> = {
  github: {
    offline: 'GitHub is not responding. Check your internet connection and try again', odd: 'GitHub sent something unexpected',
    forbidden: (path) => `This GitHub request is not allowed: ${path}`,
    noGit: 'git is not installed. Run in the terminal: xcode-select --install',
    noGh: 'gh is not installed. Install it: brew install gh, then gh auth login',
    noLogin: 'gh is not signed in. Run in the terminal: gh auth login',
    sso: (repo) => `The organization requires a separate sign-in. Open ${repo ? `“${repo}”` : 'the repository'} in your browser and approve access for GitHub CLI`,
    limit: 'The GitHub request limit is used up. It will be back within an hour',
    noAccess: (repo) => `No access to ${repo ? `“${repo}”` : 'the repository'}`,
    gone: (repo) => `The repository ${repo ? `“${repo}” ` : ''}was deleted, or you have no access to it`,
    failed: (repo, said) => `Could not get ${repo ? `“${repo}”` : 'the data'} from GitHub. Try again in a few minutes. The answer: ${said ?? 'unclear'}`,
    stopped: 'The GitHub request was stopped', loadStopped: 'The download was stopped',
    badName: 'Wrong repository name', notLink: 'This is not a link to a GitHub repository', notFound: (repo) => `The repository “${repo}” was not found`,
    empty: 'The repository is empty: nothing to study yet', taken: (path) => `The folder ${path} already exists. Choose another place`,
  },
  repo: {
    noCommits: 'The project has no commits yet', noCopy: 'Could not copy the project', noFolder: 'The project folder is gone',
    inner: 'This source is a folder inside a repository. Choose the root of the repository', noDiff: 'Could not compare the code with the earlier version',
  },
};
