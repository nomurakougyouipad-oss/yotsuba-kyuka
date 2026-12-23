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
  },
  /* 日報アプリ（yotsuba-nippo）のデータベースの住所。事務所の画面が「日曜・祝日に日報が出ている人」を見つけるために、読むだけ読む。
     日報には何も書かない。これも鍵ではなく、住所。日報の守りを強くして読めなくなった時は、ここを使う所（core.js の「日報を読む」）を直す */
  nippo: { db: "https://yotsuba-nippo-default-rtdb.firebaseio.com" }
};
