// 프리솔라 서포터즈 7기 포털 설정
// 1) 로컬/미리보기 모드: 아래 값을 비워두면 브라우저 저장소(localStorage)로 즉시 테스트할 수 있습니다.
// 2) 실서비스(81명 동시 접속) 모드: Supabase 프로젝트의 URL과 Anon Key를 입력하세요.
window.PRESOLAR_CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
  // 로컬 미리보기 모드 전용 기본 관리자 비밀번호 (실서비스에서는 Supabase DB의 app_settings 테이블에서 관리됩니다)
  DEMO_ADMIN_PASSWORD: "presolar7"
};
