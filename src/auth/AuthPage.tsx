import type { ReactNode } from 'react';
import { BrandMark } from '../components/Icons';

/** Frame of the signed-out pages: centred card with the neutral app mark. */
export default function AuthPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-brand"><BrandMark size={40} /><span>Recht lernen</span></div>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}
