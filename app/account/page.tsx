import { cookies } from 'next/headers';
import Link from 'next/link';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
const gateway = process.env.CRM_SERVER_API ?? 'http://localhost:27481';

export default async function Account() {
  const cookie = (await cookies()).get('crm_session');
  if (!cookie) return <main className="library"><h1>Sign in required</h1><p>Open the requirements workspace to sign in.</p><Link href="/">Return to workspace</Link></main>;
  const headers = { Cookie: `${cookie.name}=${cookie.value}` };
  try {
    const sessionResponse = await fetch(`${gateway}/v1/session`, { headers, cache: 'no-store' });
    if (!sessionResponse.ok) return <main className="library"><h1>Session unavailable</h1><Link href="/">Return to workspace</Link></main>;
    const session = await sessionResponse.json() as { user: { name: string; email: string } };
    const workspaceResponse = await fetch(`${gateway}/v1/workspaces`, { headers, cache: 'no-store' });
    if (!workspaceResponse.ok) throw Error('Workspace unavailable');
    const data = await workspaceResponse.json() as { organizations: { key: string; name: string }[] };
    return <main className="library"><span className="eyebrow">AUTHENTICATED ACCOUNT</span><h1>{session.user.name}</h1><p>{session.user.email}</p><h2>Accessible workspaces</h2><ul>{data.organizations.map(item => <li key={item.key}>{item.name}</li>)}</ul><Link href="/">Return to requirements workspace</Link></main>;
  } catch {
    return <main className="library"><h1>Account service unavailable</h1><p>Return to your local draft or retry when connected.</p><Link href="/">Return to workspace</Link></main>;
  }
}
