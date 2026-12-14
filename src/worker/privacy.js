// プライバシーポリシー（/privacy）
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function privacyHtml(env) {
  const claude = !!env.ANTHROPIC_API_KEY;
  const aiName = claude ? 'Anthropic社の Claude API（米国）' : 'Cloudflare社の Workers AI';
  const sections = [
    ['このアプリについて', `<p>ミニマムカレンダー（以下「本アプリ」）は、大切な人と予定を共有するためのカレンダーです。本ポリシーでは、本アプリで扱う情報と、その取り扱いについて説明します。</p>`],
    ['保存する情報', `<ul>
      <li>アカウント情報：メールアドレス、表示名、パスワード（復元できない形式でハッシュ化して保存します）</li>
      <li>カレンダーの情報：予定、シフト、記念日、カテゴリ、シフトのテンプレート、設定</li>
      <li>共有の情報：作成・参加したグループ、メンバー、権限、招待リンク（招待トークンは暗号化して保存します）</li>
      <li>通知を有効にした場合：通知の送信に必要な端末の宛先情報</li>
      <li>外部カレンダーを取り込む場合：取り込み元のURL（暗号化して保存します）と取り込んだ予定</li>
    </ul>
    <p>ログインせずに使う場合、データはお使いの端末（ブラウザ）の中だけに保存され、サーバーには送信されません。</p>`],
    ['共有の範囲', `<p>予定ごとに「自分だけ」「選んだグループ」「選んだメンバー」から公開範囲を選べます。「予定ありのみ」を選ぶと、相手にはタイトルや場所などの詳細を表示しません。公開範囲の確認はすべてサーバー側で行い、共有していないグループのメンバーには表示されません。</p>
    <p>グループから退出した場合や外された場合、そのグループに共有していたあなたの予定は相手から見えなくなり、あなたもそのグループの予定を見られなくなります。</p>
    <p>「みんなの空き日」検索では、同じグループのメンバーに対して、日ごとの「空き／予定あり／未確認」だけを伝えます（予定の内容は伝えません）。設定で、共有していない予定を空き判定に含めないようにもできます。</p>`],
    ['シフトの共有', `<p>シフトは初期設定では<strong>あなただけ</strong>が見られます。シフト画面の「共有」から、相手（グループまたはメンバー）を選んだ場合にだけ共有します。</p>
    <ul>
      <li>共有する情報は相手ごとに「シフト名・時間・休み」「時間と休みのみ」「休みの日のみ」「予定あり・なしのみ」から選べます。</li>
      <li>シフトは相手に複製されません。相手が見るたびに、サーバーがあなたの許可した範囲だけを判定して表示します。</li>
      <li>メモと読み取りに使った画像は共有しません。勤務先（シフトの場所欄）は、「シフト名・時間・休み」を選び、さらに許可した場合だけ表示します。</li>
      <li>共有はいつでも変更・停止でき、停止した相手からはすぐに見えなくなります。グループから退出した場合や外された場合も、そのグループへの共有は自動で終了します。</li>
      <li>共有相手のカレンダーでは、共有されたシフトから「共通の休み」や「仕事終わりに会える時間帯」を端末の中で計算して表示します。</li>
    </ul>`],
    ['シフト表のAI読み取り', `<p>シフト表の写真・スクリーンショット・PDF・テキストを読み取る機能では、選んだ画像（切り取った範囲のみ）を <strong>${esc(aiName)}</strong> に送信して文字を読み取ります。送信前にアプリ内でこのことを表示し、同意いただいた場合のみ送信します。</p>
    <ul>
      <li>元の画像は本アプリのサーバーに保存しません。読み取りが終わると、端末内の画像データも破棄します。</li>
      <li>読み取り結果のうち、あなたが選んだ本人のシフトだけを予定として保存します。他の従業員の情報は保存しません。</li>
      <li>読み取り結果は登録前にあなたが確認・修正できます。</li>
    </ul>`],
    ['天気と位置情報', `<p>天気を表示するために、次の情報を使います。</p>
    <ul>
      <li><strong>現在地</strong>：「現在地を使う」を押し、ブラウザで許可した場合だけ取得します。常に追跡することはありません。市区町村がわかる程度（約2km）に粗くしてから送り、天気の取得には約10kmの粒度まで丸めた座標だけを使います。</li>
      <li>取得した地域は<strong>お使いの端末の中だけ</strong>に保存し、サーバーやアカウントには保存しません。共有グループのメンバーにも公開しません。</li>
      <li>地域名を調べるために、粗くした座標を国土地理院のサービスへ、天気の取得のために丸めた座標を Open-Meteo（スイス）へ、本アプリのサーバーを経由して送ります。あなたのメールアドレスや予定の内容は送りません。</li>
      <li><strong>予定の場所の天気</strong>：「この場所の天気を見る」を押した場合だけ、場所欄の文字を地名の検索（国土地理院・Open-Meteo）に送ります。タイトルやメモは送りません。選んだ地域（地名と約100m単位の座標）は予定の情報として保存され、その予定の詳細を共有している相手にも表示されます。</li>
      <li>設定の「天気」から、いつでも天気の表示をオフにしたり、保存した地域を削除したりできます。</li>
    </ul>
    <p>天気は数値予報モデルに基づく参考値です。誤差を含むことがあるため、防災の判断には気象庁の情報をご確認ください。</p>`],
    ['外部サービス', `<ul>
      <li>Cloudflare（サーバー・データベース・AI処理、Cookieを使わないアクセス数の集計）</li>
      ${claude ? '<li>Anthropic（シフト表の読み取り）</li>' : ''}
      <li>Open-Meteo（天気予報。<a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a>、CC BY 4.0）</li>
      <li>国土地理院（地名の検索と、座標から市区町村名を調べる処理）</li>
      <li>Google Fonts（文字の表示）</li>
      <li>各ブラウザの通知サービス（通知を有効にした場合）</li>
      ${env.GOOGLE_CLIENT_ID ? '<li>Google カレンダー（連携を有効にした場合、予定の読み取りのみ）</li>' : ''}
    </ul>`],
    ['Cookie', `<p>ログイン状態を保つためにCookie（mc_session）を使います。広告やトラッキングの目的では使いません。</p>`],
    ['データの削除', `<p>設定の「アカウントを削除」から、アカウントと予定・グループの参加情報をすべて削除できます。カレンダー購読URLや招待リンクは、設定・共有画面からいつでも無効にできます。</p>`],
    ['お問い合わせ', `<p>本ポリシーに関するお問い合わせは、運営者のSNS等からご連絡ください。</p>`],
  ];
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>プライバシーポリシー｜ミニマムカレンダー</title><meta name="theme-color" content="#ffffff"><link rel="icon" href="/icons/icon-192.png">
<style>
body{margin:0;background:#F5F5F7;color:#36363B;font-family:"Zen Maru Gothic","Hiragino Maru Gothic ProN","Hiragino Sans","Noto Sans JP",sans-serif;line-height:1.85;-webkit-font-smoothing:antialiased}
main{max-width:680px;margin:0 auto;padding:calc(20px + env(safe-area-inset-top)) 18px calc(40px + env(safe-area-inset-bottom))}
a.back{display:inline-flex;align-items:center;gap:6px;color:#36363B;text-decoration:none;font-weight:700;font-size:14px;padding:8px 14px;border-radius:999px;background:#fff;border:1px solid #ECECF0}
h1{font-size:22px;margin:22px 4px 6px}p.date{margin:0 4px 18px;color:#6F6F77;font-size:13px}
section{background:#fff;border:1px solid #ECECF0;border-radius:22px;padding:18px 20px;margin:0 0 12px;box-shadow:0 1px 2px rgba(34,34,44,.04),0 8px 22px -14px rgba(34,34,44,.2)}
h2{font-size:16px;margin:0 0 6px}p,li{font-size:14px;color:#5B5B62}ul{padding-left:1.2em;margin:6px 0}
</style></head><body><main>
<a class="back" href="/">‹ カレンダーにもどる</a>
<h1>プライバシーポリシー</h1><p class="date">2026年12月 改定</p>
${sections.map(([h, b]) => `<section><h2>${h}</h2>${b}</section>`).join('')}
</main></body></html>`;
}
