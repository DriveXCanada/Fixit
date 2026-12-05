'use client';

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="en-CA">
      <body style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 420, margin: '64px auto', padding: '0 24px', textAlign: 'center' }}>
        <h1>Something went wrong</h1>
        <p>This page couldn&apos;t load. Please try again in a moment.</p>
        <p><a href="/">Home</a> · <a href="/shop/login">Log in</a></p>
        <p style={{ fontSize: 12, color: '#64748b' }}>
          Site owner: open <a href="/api/health?details=1">/api/health?details=1</a> to see what is failing.
          {error.digest && <> Error code {error.digest}.</>}
        </p>
      </body>
    </html>
  );
}
