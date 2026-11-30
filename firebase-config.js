/* ===========================================================
   Firebase 웹 앱 설정
   -----------------------------------------------------------
   여기 값은 브라우저에 내려가는 공개 설정입니다(비밀번호가 아님).
   실제 접근 제어는 Firestore 보안 규칙이 담당합니다:
     allow read, write: if request.auth != null
                        && request.auth.token.email == 'cngiddksla3@gmail.com';
   =========================================================== */

window.FIREBASE_ALLOWED_EMAIL = "cngiddksla3@gmail.com";

/* Firebase Console → pickle-office-chuchu → 프로젝트 설정 → 내 앱(pickle-office) */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyBkFbXrMSe4r9rY88R6QeS8BeEyy1n584o",
  authDomain: "pickle-office-chuchu.firebaseapp.com",
  projectId: "pickle-office-chuchu",
  storageBucket: "pickle-office-chuchu.firebasestorage.app",
  messagingSenderId: "64429871297",
  appId: "1:64429871297:web:fb9686ce29e77a90ce4440"
};
