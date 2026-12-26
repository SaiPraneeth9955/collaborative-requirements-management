'use client';
export default function ErrorPage({ reset }: { reset: () => void }) { return <main className="loading"><h1>Workspace unavailable</h1><button onClick={reset}>Retry</button></main>; }
