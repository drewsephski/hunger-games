'use client';
import dynamic from 'next/dynamic';
// The whole experience is client-side: WebGL, IndexedDB and a simulation clock. The server only proxies minds.
const App = dynamic(() => import('@/ui/App'), { ssr: false, loading: () => <div className="boot">Genesis</div> });
export default function Page() { return <App />; }
