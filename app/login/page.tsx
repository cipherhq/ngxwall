import Link from 'next/link';

type Props = { searchParams: Promise<{ error?: string }> };
export default async function Login({ searchParams }: Props) {
  const { error } = await searchParams;
  return <main className="auth-screen"><div className="auth-card"><Link href="/" className="brand">ngxwall</Link><h1>Sign in</h1><p>Sign in with your Google account to continue.</p>{error === 'denied' && <p role="alert">ngxwall is invite only. Ask the owner for access.</p>}{error === 'signin' && <p role="alert">Unable to sign in. Please try again.</p>}<form action="/auth/signin" method="post"><button type="submit">Continue with Google</button></form><p>AI powered news aggregator. Not financial advice.</p></div></main>;
}
