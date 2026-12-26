import type { Metadata } from 'next';
import './styles.css';

export const metadata: Metadata = { title: 'Requirements Management', description: 'Collaborative engineering specifications and revision review' };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
