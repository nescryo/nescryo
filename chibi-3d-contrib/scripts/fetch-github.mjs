import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.join(__dirname, '..', 'public', 'contrib-data.json');

const QUERY = `
query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
          }
        }
      }
    }
  }
}
`;

export async function fetchGitHubContributions(username, token) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'chibi-3d-contrib'
    },
    body: JSON.stringify({ query: QUERY, variables: { login: username } })
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error: ${res.status} ${res.statusText}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const calendar = json.data?.user?.contributionsCollection?.contributionCalendar;
  if (!calendar) {
    throw new Error(`No contribution calendar returned for user "${username}"`);
  }

  const weeks = calendar.weeks.map((w) =>
    w.contributionDays.map((d) => ({
      date: d.date,
      count: d.contributionCount,
      level: d.contributionLevel
    }))
  );

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        source: 'github-graphql',
        username,
        totalContributions: calendar.totalContributions,
        weeks
      },
      null,
      2
    )
  );

  console.log(
    `Fetched ${calendar.totalContributions} contributions (${weeks.length} weeks) for ${username} -> ${outPath}`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const username = process.env.USERNAME || process.env.GITHUB_REPOSITORY_OWNER;
  const token = process.env.GITHUB_TOKEN || process.env.PAT_TOKEN;
  if (!username || !token) {
    console.error('Set USERNAME and GITHUB_TOKEN environment variables to fetch live data.');
    process.exit(1);
  }
  fetchGitHubContributions(username, token).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
