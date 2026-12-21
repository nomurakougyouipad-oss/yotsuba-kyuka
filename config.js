/* 休みポイント：Firebase のつなぎ先。
   Firebase の画面の「ウェブアプリの設定（firebaseConfig）」を、下の firebase: の所に入れる。
   これは鍵ではなく、アプリの住所のようなもの（今の日報アプリも HTML に入れている）。
   守りは、データベースのルール（database.rules.json）でかける。
   管理者のパスワードや、サービスアカウントの鍵は、ここにも、ほかのファイルにも入れない。 */
window.KYUKA_CONFIG = {
  firebase: {
    apiKey: "AIzaSyD9qTpd94yXvMtyOAWFRftLtX6jRGhbRaE",
    authDomain: "yotsuba-kyuka.firebaseapp.com",
    databaseURL: "https://yotsuba-kyuka-default-rtdb.firebaseio.com",
    projectId: "yotsuba-kyuka",
    storageBucket: "yotsuba-kyuka.firebasestorage.app",
    messagingSenderId: "990672192310",
    appId: "1:990672192310:web:d73fcfd90f4b232991e997"
  }
};
