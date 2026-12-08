// 404 안내 — 없는 주소로 들어온 경우 한국어 안내와 빌더로 돌아가는 링크
import Link from 'next/link';

export const metadata = { title: '페이지를 찾을 수 없습니다' };

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-4" style={{ backgroundColor: '#F7F8FB', color: '#1D2433' }}>
      <div className="w-full max-w-md rounded-2xl border bg-white p-8 text-center" style={{ borderColor: '#E4E7EE' }}>
        <p className="text-sm font-bold" style={{ color: '#B73564' }}>404</p>
        <h1 className="mt-2 text-xl font-black">요청하신 페이지를 찾을 수 없습니다</h1>
        <p className="mt-2 text-sm leading-relaxed" style={{ color: '#424B5E' }}>
          주소가 바뀌었거나 잘못 입력되었을 수 있습니다. 입력하신 견적은 이 브라우저에 저장되어 있습니다.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex h-11 items-center justify-center rounded-xl px-5 text-sm font-bold text-white"
          style={{ backgroundColor: '#B73564' }}
        >
          단가 빌더로 돌아가기
        </Link>
      </div>
    </main>
  );
}
