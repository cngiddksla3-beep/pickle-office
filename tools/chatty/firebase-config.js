/* ===========================================================
   Firebase 웹 설정
   -----------------------------------------------------------
   여기 값은 브라우저에 내려가는 공개 설정입니다(비밀번호가 아님).
   실제 접근 제어는 서버 규칙이 담당합니다:
     · Cloud Firestore  → office/state 는 로그인한 소유자 계정만
     · Realtime Database → /messages 도 소유자 계정만 (아래 규칙)
         ".read"  : "auth != null && auth.token.email == 'cngiddksla3@gmail.com'"
         ".write" : "auth != null && auth.token.email == 'cngiddksla3@gmail.com'"
   =========================================================== */

window.FIREBASE_ALLOWED_EMAIL = "cngiddksla3@gmail.com";

/* [실시간 지시] 방에서 허용하는 계정 목록 (RTDB 규칙과 같아야 합니다) */
window.PICKLE_ALLOWED_EMAILS = ["cngiddksla3@gmail.com"];

/* Firebase Console → pickle-office-chuchu → 프로젝트 설정 → 내 앱(pickle-office) */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyBkFbXrMSe4r9rY88R6QeS8BeEyy1n584o",
  authDomain: "pickle-office-chuchu.firebaseapp.com",
  databaseURL: "https://pickle-office-chuchu-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "pickle-office-chuchu",
  storageBucket: "pickle-office-chuchu.firebasestorage.app",
  messagingSenderId: "64429871297",
  appId: "1:64429871297:web:fb9686ce29e77a90ce4440"
};
