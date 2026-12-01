// 오프라인 폴백 페이지 — 외부 의존(폰트 CDN·API) 0건. 자립 렌더.
// 서비스워커가 문서 요청 실패 시 이 페이지로 폴백.

export const metadata = {
  title: "오프라인",
  description: "네트워크 연결이 끊겼습니다. 연결이 복구되면 새로고침해 주세요.",
};

export default function OfflinePage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "2rem",
        backgroundColor: "#F7F8FB",
        color: "#1D2433",
        fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
        textAlign: "center",
      }}
    >
      <div
        style={{
          maxWidth: "480px",
          width: "100%",
          backgroundColor: "white",
          border: "2px solid #E4E7EE",
          borderRadius: "1.5rem",
          padding: "2rem",
          boxShadow: "0 4px 24px rgba(0,0,0,0.06)",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "72px",
            height: "72px",
            borderRadius: "50%",
            backgroundColor: "#FFE8ED",
            color: "#B73564",
            fontSize: "2.5rem",
            margin: "0 auto 1rem",
          }}
        >
          📡
        </div>
        <h1
          style={{
            fontSize: "1.5rem",
            fontWeight: 800,
            marginBottom: "0.75rem",
          }}
        >
          오프라인 상태
        </h1>
        <p
          style={{
            fontSize: "0.95rem",
            color: "#424B5E",
            lineHeight: 1.6,
            marginBottom: "1.5rem",
          }}
        >
          네트워크 연결을 확인해 주세요.
          <br />
          연결이 복구되면 새로고침해 주세요.
        </p>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.5rem",
            fontSize: "0.85rem",
            color: "#5A6478",
            textAlign: "left",
            backgroundColor: "#F7F8FB",
            padding: "1rem",
            borderRadius: "0.75rem",
          }}
        >
          <div>✓ 이미 열어 보신 화면은 연결 없이도 다시 열 수 있습니다</div>
          <div>✓ 입력하신 견적은 이 기기에 저장되어 있습니다</div>
          <div>✓ 지도와 이동시간 계산은 연결이 복구된 뒤 이용하실 수 있습니다</div>
        </div>
      </div>
    </main>
  );
}
