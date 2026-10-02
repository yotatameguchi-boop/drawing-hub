# Drawing Hub — 建築図面のレビュー基盤

紙で描いた図面を取り込み、**版（Rev.）を重ねて比較**し、**図面上の位置を指した指摘**と
**全員で書き換えられる赤入れレイヤー**で検図するツール。単一 HTML ファイルの Claude Artifact として動きます。

## 公開先

| | リンク | 入り方 |
| --- | --- | --- |
| Claude Artifact（本体） | <https://claude.ai/artifact/D9FSurdkX5S7vpxvvfSP22> | リンクを知っていれば開ける |
| 使い方ガイド | <https://claude.ai/artifact/5nXWQ64Y4no8e1XTCZREk1> | 共有された人のみ |
| Vercel（自前ホスト） | <https://drawing-hub-eight.vercel.app> | 合言葉 |
| Docker | `docker compose up -d` → <http://localhost:8080> | 合言葉 |

同じ `index.html` が3つの環境で動きます。アプリが使う `window.claude`
（文書ストア・ファイル保管・ダウンロード・AI）を、環境ごとに別の実装が提供する作りです。

| 環境 | 文書と図面の保存先 |
| --- | --- |
| Claude Artifact | アーティファクト実行環境のデータベース |
| Vercel | Vercel Blob（`server/store-blob.mjs`） |
| Docker | コンテナのボリューム上のファイル（`server/store-fs.mjs`） |

## 画面構成

ダッシュボード型をやめ、**ボタンを押すと機能ごとの画面に遷移する**構成です（スマートフォンでの現場利用が主目的のため）。

```
ホーム（プロジェクト＋図面一覧）
 └ 図面ハブ（プレビュー＋機能ボタン）
     ├ 指摘事項 → 指摘詳細 → 指摘を追加
     ├ 図面を見る（拡大・ピン・指摘を打つ）
     ├ 赤入れ / 版を比較 / 3Dパース / AI検図
     ├ 版を追加（撮影・画像・PDF・SVG・3Dモデル）
     └ 関連図面 / 検図結果 / 版の履歴
ホーム → 発行セット → 図面目録
```

各画面は独立したスクリーンとして `SCREENS` に登録され、`go()` / `back()` の履歴スタックで遷移します。
下部に固定のタブ（ホーム／図面／指摘／設定）があり、階層を一段で行き来できます。

見た目は GitHub モバイルのグループ化リストに寄せています。薄いグレー地に角丸16pxの白いカード、
カードの外に大きなセクション見出し、行は「色付きアイコンタイル＋見出し＋補足＋シェブロン」、
区切り線はアイコン幅ぶん内側から。アイコンの色は分野（意匠=紺／構造=橙／設備=緑／外構=青緑）と
機能で塗り分けています。

## できること

| 機能 | 内容 |
| --- | --- |
| 原図の取り込み | カメラ撮影 / 画像 / PDF / SVG。撮影画像は四隅を指定して**台形補正**、**白飛ばし・線画化**で紙の影を除去 |
| 3D / パース | GLB・glTF を登録すると、同じ図面カードの中で **図面 ⇄ 3Dパース をワンボタンで切替**。パース／アイソメ、南東北西・上からの視点、モデル表面への指摘（アングルごと保存）、見ているアングルをパース画像として版に書き出し |
| 版管理 | Rev.A, B, C… と積み上げ、変更内容メモと登録者を記録。2Dの版と3Dの版は同じ図面にぶら下がる |
| 版の比較 | 単票 / 重ね（旧版=朱・新版=紺）/ ワイプ / 並べて。透過率と境界はスライダーで調整。変更箇所を検出して改訂雲を自動で打つ |
| BCF 書き出し | 指摘を buildingSMART の BCF 2.1 形式で書き出し、Revit・Navisworks・Solibri・BIMcollab に渡す |
| 指摘 | 図面上をクリックして起票。分類（意匠・構造・設備・法規）、状態（未対応・対応中・完了）、返信スレッド |
| 赤入れ | ペン・直線・引出し・矩形・雲マーク・文字。**他の人が描いた要素も選択・移動・修正・削除できる** |
| AI検図（Copilot） | 表示中の版の画像を Claude に読ませ、法規・納まり・整合・設備取り合いの観点で指摘候補を最大6件提示。**採用したものだけ**が指摘として起票され、同時に該当範囲へ改訂雲と件名が自動で描かれる |
| 改訂雲の自動生成 | 2つの版の画素差分から変更領域を検出し、その範囲に改訂雲を一括で打つ |
| 発行セット | ある時点の各図面の版を凍結して記録（GitHubのRelease相当）。宛先・発行日つき、図面目録をCSV出力、その版を開き直せる |
| 図面間の参照 | 「この図面はA-101に依存する」を登録。参照先に新しい版が上がると**「要確認」が自動で立つ** |
| 担当と期限 | 指摘に担当者と回答期限。自分宛・期限超過での絞り込み |
| 検図結果 | 承認 / 条件付承認 / 要修正 を所見つきで記録 |
| 書き出し | 指摘一覧を CSV（Excel 用 BOM 付き）で保存 |
| 公開範囲 | プロジェクト単位で「オープン」/「プライベート」 |

## 公開範囲の仕組み

アプリ内の表示上の区別ではなく、**保存先そのものを分けています**。

- **オープン** … `projects/**` に保存。このページを開ける人全員が閲覧・指摘できる
- **プライベート** … `vault/**` に保存。`vault` は `read: admin / write: admin` のルールを宣言しているため、
  「編集可」で共有された人以外にはサーバー側で存在しないものとして返る（図面も指摘も一覧に出ない）

切り替えると、図面・版・指摘・赤入れをまとめて保管領域ごと移送します。

## データ構造（Artifact の db capability）

```
projects/{pid}                                  … オープンなプロジェクト
vault/{pid}                                     … プライベートなプロジェクト（編集権限者のみ）
  └ drawings/{did}                              … 図面（図番・図名・分野・縮尺・検図結果）
      ├ revs/{rid}                              … 版（view: "2d" | "3d"、画像・モデルは assets の id を保持）
      ├ sets/{sid}   ※プロジェクト直下  … 発行セット（各図面の版のスナップショット）
      ├ marks/{mid}                             … 指摘（2Dは正規化座標 x,y／3Dはワールド座標 p とカメラ cam）
      └ edits/{eid}                             … 赤入れ要素（1 要素 1 ドキュメント＝同時編集に強い）
```

図面の画像・PDF・SVG は `assets` capability に保管し、ドキュメントには id だけを持ちます。

## 3Dモデルの扱い

Artifact の `assets` はバイナリの 3D 形式を直接受け付けないため、GLB/glTF は
`{format, name, b64}` の JSON にラップして `application/json` として保管し、
表示時に base64 を戻して three.js の `GLTFLoader.parse()` に渡しています。
このため実質 **約14MB までの GLB** が上限です。Draco 圧縮・KTX2 テクスチャは未対応。
three.js は jsDelivr から動的に読み込みます（3Dに切り替えたときのみ）。

## OSS から取り込んだ考え方

外部ライブラリは読み込まず、公開されている手法と標準の「考え方」を実装に落としています。

### 1. Sauvola の適応二値化（線画モード）

しきい値を画素ごとに `T = m(1 + k(s/R − 1))`（m=局所平均、s=局所標準偏差、k=0.2、R=128）で決めます。
単純な平均しきい値と違い、**真っ白な余白では s が小さくなって T が下がる**ため、紙のムラや
スキャンノイズを線として拾いません。積分画像を2枚（値と二乗）作ることで、窓の平均と分散を
画素あたり O(1) で取れます。scikit-image の `threshold_sauvola` / OpenCV ximgproc と同じ作りです。

出典: J. Sauvola, M. Pietikäinen, "Adaptive document image binarization", Pattern Recognition 33(2), 2000.

### 2. ずれに強い差分検出（改訂雲の自動生成）

紙の図面を2回撮れば、必ず数画素ずれます。素朴に引き算すると**ずれただけで全部が「変更」に見えます**
（合成図面での実測: 3px ずらしただけで 3,602 画素が差分として出る）。そこで:

1. 両方を Sauvola で線のマスクに落とし、露出とコントラストの差を消す
2. 粗い解像度でブロックマッチングし、一番線が重なる平行移動量を総当たりで求めて位置を合わせる
3. **相手を膨張させてから差を取る** — 1〜2画素のにじみや角の丸まりを変更と見なさない
   （OpenCV ベースの文書比較で使われる定石。pixelmatch のアンチエイリアス除外と同じ狙い）
4. 追加された線と消えた線を別々に数え、格子に落として連結成分をまとめる

結果として、上の合成図面では「ずれだけ」で検出 0 件、実際に部屋を足したときだけ 1 件を正しい位置に返します。

### 3. BCF 2.1（BIM Collaboration Format）

buildingSMART の指摘交換の公開標準です。`.bcfzip` は「トピックのGUIDごとのフォルダに
markup.bcf / viewpoint.bcfv / snapshot.png を入れた ZIP」という素直な構造なので、
無圧縮 ZIP を自前で組み立てて外部ライブラリ無しで書けます。

Drawing Hub の指摘と BCF トピックは、もともと形がほぼ同じでした。

| Drawing Hub | BCF 2.1 |
| --- | --- |
| 件名 | `Topic/Title` |
| 内容 | `Topic/Description` |
| 分類（意匠・構造…） | `Topic/Labels` |
| 状態（未対応・対応中・完了） | `Topic/TopicStatus`（Open / In Progress / Closed） |
| 重要度 | `Topic/Priority` |
| 担当・回答期限 | `Topic/AssignedTo` `Topic/DueDate` |
| 返信 | `Comment` |
| **3D指摘のカメラ** | **`VisualizationInfo/PerspectiveCamera`** |

3D の指摘をアングルごと保存してあるので、受け取った側が**同じ視点で開けます**。
three.js は Y が上、IFC / BCF は Z が上なので、書き出し時に座標系を変換しています
（`(x, y, z) → (x, −z, y)`）。2D の指摘には、図面にピンを描いた snapshot.png を同梱します。

出典: [buildingSMART/BCF-XML release_2_1](https://github.com/buildingSMART/BCF-XML/tree/release_2_1/Documentation)

## 自前で動かす（Docker）

Claude Artifact 版は組織内の人にしか共有できません。社外の設計協力者や施工者にも渡したい場合は、
Docker で自前のサーバーに立てます。アーティファクト実行環境が提供している `window.claude`
（データベース・ファイル保管・ダウンロード・AI）を、`server/` の Node サーバーと `server/shim.js`
が肩代わりするので、**`index.html` は 1 文字も変えずにそのまま動きます**。

```bash
cp .env.example .env
# SESSION_SECRET と EDITOR_PASSWORD を必ず設定する
#   openssl rand -base64 32   でシークレットを生成
docker compose up -d --build
```

http://localhost:8080 を開いて合言葉を入れれば使えます。

### 合言葉と権限

アーティファクト版の「編集可／閲覧可」に対応するものを、2つの合言葉で表現しています。

| 環境変数 | 入った人ができること |
| --- | --- |
| `EDITOR_PASSWORD` | 図面の取り込み、プライベート工事の閲覧、すべての読み書き |
| `VIEWER_PASSWORD` | オープンな工事の閲覧、指摘・返信・赤入れ（図面の取り込みは不可） |

`VIEWER_PASSWORD` を空にすると、閲覧専用のログインが無効になります。
プライベートにした工事は `vault/` 以下に保管され、**閲覧者の要求はサーバー側で弾かれます**
（存在しないものとして返るので、一覧にも出ません）。

### AI検図

`ANTHROPIC_API_KEY` を入れると AI検図が有効になります。鍵はサーバー側だけに置かれ、ブラウザには渡りません。
未設定なら、アプリ側で AI検図の項目が自動的に無効表示になります。

### データの置き場所

`drawing-hub-data` という名前付きボリュームの中に入ります。

- `/data/docs.json` … 工事・図面・版・指摘・赤入れ・発行セット
- `/data/blobs/` … 図面の画像・PDF・SVG・3Dモデルの実体
- `/data/blobs.json` … 実体のメタ情報

バックアップは次の1行で取れます。

```bash
docker run --rm -v drawing-hub-data:/data -v "$PWD:/out" alpine tar czf /out/drawing-hub-backup.tgz -C /data .
```

### Vercel に出す場合

```bash
vercel link --project drawing-hub
vercel blob create-store drawing-hub --access private --yes   # BLOB_READ_WRITE_TOKEN が入る
vercel env add SESSION_SECRET production      # 以下は値を標準入力から
vercel env add EDITOR_PASSWORD production
vercel env add VIEWER_PASSWORD production
vercel deploy --prod
```

Blob ストアは非公開で作り、図面の実体はサーバー側がトークンを付けて取得して
ブラウザへ中継します（`/_blob/<id>`）。blob の URL が外へ出ないので、
非公開の工事の図面を URL 直叩きで取られることはありません。

### 公開するときに必ずやること

- **HTTPS の後ろに置く。** 合言葉が平文で流れます。Caddy や nginx でリバースプロキシを立て、
  証明書を付けてください。カメラでの撮影も、HTTPS か localhost でないとブラウザが許可しません。
- **合言葉を強いものにする。** 総当たり対策は入れていません。社外に公開するなら、
  リバースプロキシ側でレート制限をかけてください。
- 認証は合言葉の共有制です。誰が書いたかは各自が入力した表示名の自己申告のままで、
  この点はアーティファクト版と変わりません。

### 構成

```
server/core.mjs        … リクエスト処理の本体（認証・文書・ファイル・AI中継）
server/store-fs.mjs    … 保存先: ファイルシステム（Docker）
server/store-blob.mjs  … 保存先: Vercel Blob（サーバーレス）
server/server.mjs      … Docker 用の起動口（http サーバー）
server/shim.js         … ブラウザに配る window.claude の実装
api/index.mjs          … Vercel の関数エントリ
index.html / guide.html … アーティファクト版と同一ファイル
```

保存先は `store` インターフェース越しに差し替えます。Docker は 1 プロセスなので
文書をまとめて 1 枚の JSON に持ちますが、サーバーレスでは状態を持てないため
**文書 1 件につき blob 1 つ**にしています。1 枚にまとめると、同時に別の文書を
書いたときに互いを潰してしまうためです。

サーバーは `index.html` をリクエストのたびに読み、アーティファクト実行環境と同じ
HTML スケルトンで包んで返します。アプリ本体を更新したら、コンテナを再起動するだけで反映されます。

## 制約

- 動作には Claude Artifact のランタイム（`db` / `assets` / `downloads`）が必要です。
  素の Web サーバーに置くと「未接続（閲覧のみ）」になります。GitHub はソース管理用です。
- 閲覧者の識別子を取れないため、投稿者は各自が入力した**表示名**で記録されます。
  承認の真正性が要る用途（法的な主張が必要な検図記録）には、本物の認証基盤が必要です。
- AI検図の結果は候補にすぎません。採用操作を経るまで記録には入らず、内容は人が確かめる前提です。
- 図面の実体（画像）は推測困難な URL で配信されます。プライベートでもドキュメント側でのみ id を秘匿します。
- PDF は pdf.js でページを画像化して取り込みます（元 PDF も併せて保管）。CAD 由来で
  フォントが埋め込まれていない PDF は文字が欠けることがあります。その場合は SVG 書き出しを推奨。

## 開発

単一ファイル `index.html`。ビルド不要。更新は Claude Code から同じ URL へ再公開します。
