# HOME-SERVER

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![C++](https://img.shields.io/badge/C%2B%2B-26-blue.svg)](https://isocpp.org/std/the-standard)
[![CMake](https://img.shields.io/badge/CMake-3.25+-green.svg)](https://cmake.org/)

archiveは、メディアビューアー、メモ管理、ユーザー管理機能を統合したWebベースのホームサーバーシステムです。

## 目次

- [主な機能](#主な機能)
- [セットアップ](#セットアップ)
- [使用方法](#使用方法)
- [プロジェクト構造](#プロジェクト構造)
- [権限システム](#権限システム)
- [トラブルシューティング](#トラブルシューティング)
- [技術仕様](#技術仕様)
- [注意事項](#注意事項)
- [ライセンス](#ライセンス)
- [開発者向け](#開発者向け)

## 主な機能

### 認証システム
- **JWTトークンベース認証**: 安全なトークン管理
- **権限管理**: 管理者と一般ユーザーの権限分離
- **トークン期限**: `SESSION_TIMEOUT_MINUTES`で指定

### マルチメディアビューアー (Viewer)
- メディアファイルの閲覧・管理
- タグの編集
- 検索機能とフィルタリング
- レスポンシブデザイン対応

### メモ管理 (Memo)
- メモの作成・編集・管理
- 共有メモの作成・編集・管理

### ユーザー管理
- ユーザーの登録・削除
- 権限の昇格・降格
- 管理者権限による管理機能

## クイックスタート

### ローカルビルド

事前にnginxの設定を行う必要があります．

```bash
# 依存関係のインストール
sudo apt install build-essential cmake libssl-dev pkg-config
# Crowのインストール
git clone https://github.com/CrowCpp/Crow.git
mkdir build && cd build
cmake .. -DCROW_BUILD_EXAMPLES=OFF -DCROW_BUILD_TESTS=OFF
make install

# ビルドと実行
make install
```

## セットアップ

### 前提条件
- C++26対応のコンパイラ (GCC 14以上)
- OpenSSLライブラリ
- systemd (Linux)
- nginx または Apache

新しいコンパイラを導入していて実行時にリンクエラーが発生する場合，LDFLAGSを確認してください．  
例えば`/usr/local/bin/g++`を使う場合，
`export LDFLAGS="-Wl,-rpath=/usr/local/lib64 -L/usr/local/bin/lib64`のように記述する必要があります．

### 1. nginxの設定
```bash
sudo apt install nginx
cd /etc/nginx/sites-available
sudo vim default
```
設定ファイルに`config/nginx.default.example`を参考に必要な情報を追加．
```bash
sudo systemctl reload nginx
```

### 2. ビルド方法

```bash
# 依存関係のインストール
sudo apt install build-essential cmake libssl-dev pkg-config

# C++26対応のためGCC 14+をインストール（Ubuntu 24.04以降）
apt search '^g\+\+-[0-9]+$' # これで見つかる一番新しいバージョンを使う
sudo apt install gcc-14 g++-14
sudo update-alternatives --install /usr/bin/gcc gcc /usr/bin/gcc-13 130 \
    --slave /usr/bin/g++ g++ /usr/bin/g++-13

# Crowのインストール
git clone https://github.com/CrowCpp/Crow.git
mkdir build && cd build
cmake .. -DCROW_BUILD_EXAMPLES=OFF -DCROW_BUILD_TESTS=OFF
make install

# ビルドとsystemdへの登録と実行
# このコマンドは`config/param.json`の設定が終わってから行うこと
# このコマンドはsystemdへ登録する`.service`ファイルを配置し終わった後に行うこと
make install
```

### 3. 起動準備
`make install`は`makefile.env`に`SERVICE=service_name`で指定された名前のサービスとして起動します．
`make install`はビルド産物`build/home-server`をそのまま起動します．`/usr/local`などへインストールする場合は`cmake --install build`を使ってください（`config/home-server.service.in`の見本は`/usr/local/bin/home-server`を指しています）．
`/etc/systemd/system/service_name.service`を必要とします．  
`.service`ファイルは`config/home-server.service.in`を参考に記述してください．

サーバーが書き込む場所は次の3か所です．ユニットで`ProtectSystem=strict`を有効にする場合は，`ReadWritePaths`にこれらを列挙してください（列挙した場所以外は読み取り専用になります）．

- ユーザー情報: `USER_STORE_PATH`で指定したファイル（相対指定の場合は`WorkingDirectory`基準）
- メモ: `<WorkingDirectory>/memo`（ディレクトリが無い場合は起動時に作成します）
- メディアのタグ: `VIEWER_DIR`配下の`.viewer.json`

見本の`config/home-server.service.in`は`StateDirectory=home-server`で`/var/lib/home-server`を作成し，`WorkingDirectory`をそこに向ける構成です．この構成ではユーザー情報とメモは状態ディレクトリに集約され，`ReadWritePaths`にはタグの書き込み先である`VIEWER_DIR`だけを列挙すればよいことになります．設定ファイルは`--config`で絶対パスを明示してください．

システムは起動時に `config/param.json` ファイルから設定パラメータを読み込みます。  
詳しくは`config/param.json.example`を参照．

### `param.json` の必須設定

`config/param.json.example`はそのままJSONとして読み込めます。記載されている項目はすべて必須です。未指定や型違いがあるとarchiveは起動しません。`USER_STORE_PATH`、`VIEWER_SCAN_INTERVAL_SECONDS`、`SHARED_MEMO_AUTO_APPROVAL_LIMIT_BYTES`、`VIEWER_PUB_LIST`も省略できません。

`enabled_functions`では機能を選びます。指定できる値は`viewer`、`memo`、`browser`です。空配列ならすべて無効です。Browserは有効化されていても管理者だけが利用できます。UIの表示に加え、各APIと接続開始時にもサーバーが権限を確認します。

それ以外の設定もすべて必須です。`SESSION_TIMEOUT_MINUTES`はセッション期限、`SERVER_PORT`と`SSL_CERT_PATH`/`SSL_KEY_PATH`はHTTPSサーバー設定、`JWT_SECRET_KEY`と`IS_DEVELOPMENT`は認証設定です。`ALLOWED_ORIGINS`、`ALLOWED_METHODS`、`ALLOWED_HEADERS`はWebアクセス設定、`VIEWER_DIR`、`VIEWER_PUB_LIST`、`VIEWER_SCAN_INTERVAL_SECONDS`はViewer設定です。`USER_STORE_PATH`と`SHARED_MEMO_AUTO_APPROVAL_LIMIT_BYTES`も必ず値を指定してください。

Browserの`BROWSER_NETWORK_POLICY`は現在`loopback_only`だけを受け付けます。

#### JWT秘密鍵の生成方法
JWTの秘密鍵（`JWT_SECRET_KEY`）は十分な長さのランダムな文字列を使用してください。

Linux/macOSターミナルで安全なランダムキーを生成する例：
```sh
# 32バイトのランダムな英数字（Base64）
openssl rand -base64 32
# 64バイトの16進数文字列
openssl rand -hex 64
```
生成した文字列を `config/param.json` の `JWT_SECRET_KEY` に設定してください。


### 4. 初回起動

初回起動時は、任意のユーザー名とパスワードで管理者アカウントを作成できます。  
システム起動後、ブラウザでアクセスして初回ユーザー登録を行ってください。  
初回起動時に登録するユーザー以外のすべてのユーザーは管理者権限を持つユーザーが登録しなければ登録できません．  

ユーザー情報は`config/param.json`の`USER_STORE_PATH`で指定したファイルに保存されます。コマンドラインの`--config`（または`-c`）で設定ファイルを指定した場合は、その設定が優先されます。相対パスはサーバーの作業ディレクトリを基準にします。
メモはサーバーの作業ディレクトリ配下の`memo/`に，メディアのタグは`VIEWER_DIR`配下の`.viewer.json`に保存されます。
ユーザー情報ファイルとタグファイルは、書き込み時に`0600`（所有者のみ読み書き可）の権限で作り直します。
パスワードはソルトが付加されハッシュ化されるため，内部を閲覧されても直ちに問題にはなりません．  
nginxの設定で`client/public/`と`client/src/`だけを静的配信するため，nginxの設定が不適切な場合は流出する可能性があるので管理には注意が必要です．

### 5. サービス管理

```bash
# systemdに登録し起動
make install

# サービス状態確認
make see

# サービス監視
make watch

# サービス再起動
make reload

# サービス停止
make stop
```

### 管理者限定機能の準備

Browserを使う場合にだけ、次の追加準備を行います。ホーム画面にリンクを出すかどうかとは別に、サーバーの認可処理が`enabled_functions`と管理者ロールを確認します。

`config/nginx.default.example`にはBrowserの認証付きloopback中継を追加しています。利用するサーバー上のNginx設定へ反映してreloadしてください。
この設定例の`/home/user/archive`は配置先の例です。`root`と`alias`のパスは、実際にarchiveを配置したディレクトリへすべて合わせてください。

#### Browser

Browserはアクセス元の端末にある通常のブラウザーを使います。ホーム画面からBrowserを開き、ポート番号を入力すると、ArchiveのNginxが`127.0.0.1:<port>`へHTTP中継します。接続先を外部ホストに指定する機能はありません。Browser機能を`enabled_functions`に含め、管理者としてログインしてください。

サーバー上でChromium、noVNC、websockifyなどを用意する必要はありません。NginxのBrowser用locationを設定してreloadしてください。中継先のサービスが停止している場合は502になります。

ポートにはHTTPサービスを指定してください。相対URLを使うサービスは動作しやすい一方、`/`から始まる絶対パスや、固定のホスト名へリダイレクトするサービスは、URLの書き換えに対応していないため正常に動かない場合があります。中継したページはArchiveと同じWebオリジンで開くため、信頼できるローカルサービスだけに接続してください。

#### Browserが開かないとき

- Browserの画面が404なら、稼働中のNginx設定に`location = /browser.html`と`/browser/<port>/`の中継locationが入り、設定reload済みか確認してください。`enabled_functions`にも`browser`が必要です。
- 接続時に502なら、入力したポートでサーバーの`127.0.0.1`にHTTPサービスが待ち受けているか確認してください。

   ```bash
   sudo nginx -T | rg -n -C 2 -F -e 'location = /browser.html' -e 'location = /_browser_auth' -e 'browser_port'
   sudo nginx -t && sudo systemctl reload nginx
   ```

## 使用方法

### 初回ユーザー登録

1. ブラウザで `https://your-domain.com/` にアクセス
2. 任意のユーザー名とパスワードで管理者アカウントを作成
3. 初回ユーザーは自動的に管理者権限を取得

ローカル用を想定しているのでドメインは直接IPアドレスを入力することになるだろう．  
サーバーマシンのIPアドレスはルーターの設定で固定することを推奨する．

### ログイン

1. ブラウザで `https://your-domain.com/` にアクセス
2. 登録済みのユーザー名とパスワードを入力してログイン
3. JWTは有効期限付きのHttpOnly Cookieに保存され、ブラウザ再起動後も期限内はログイン状態が維持されます

### 機能利用

#### ホーム画面
- **Viewer**: 画像ビューアーにアクセス
- **Memo**: メモ管理にアクセス
- **ハンバーガーメニュー**: ユーザー管理とログアウト

#### マルチメディアビューアー
- 画像/動画/音声/テキストの閲覧とナビゲーション
- タグの編集
- 検索機能によるメディア検索
- ディレクトリベースの検索

管理対象外の実体へ解決されるシンボリックリンクや、許可規則から到達できないリンクはViewerで扱わず警告します。ハードリンクは検出が保証できないため、警告して無視します。

#### メモ管理
- 新規メモの作成
- 既存メモの編集・削除
- ログに残らない共有メモ

#### Browser（管理者のみ）
- **Browser**: 利用者側のブラウザーからArchive経由で`http://127.0.0.1:<任意のポート>`へ接続します。接続先サービスのログインはそのサービス側で行います。

### ログアウト
- ハンバーガーメニューから「ログアウト」をクリック
- 自動ログアウトの時間は`config/param.json`で分単位で指定する．

## プロジェクト構造

```
archive/
├── CMakeLists.txt
├── config
│   ├── home-server.service.in
│   ├── nginx.default.example
│   ├── param.json
│   └── param.json.example
├── server
│   ├── include
│   │   ├── app
│   │   │   ├── memo/
│   │   │   └── viewer/
│   │   ├── lib/
│   │   └── manager
│   │       ├── auth/
│   │       └── users/
│   └── src
│       ├── app
│       │   ├── memo/
│       │   └── viewer/
│       ├── main.cpp
│       └── manager
│           ├── auth/
│           └── users/
├── client
│   ├── public
│   │   ├── index.html
│   │   ├── memo.html
│   │   ├── user_register.html
│   │   └── viewer.html
│   └── src
│       ├── common.css
│       ├── common/
│       ├── memo/
│       └── viewer/
│           └── api/
├── LICENSE
├── Makefile
├── makefile.env
├── README.md
└── doc
    ├── arch/
    └── code.md
```

## 権限システム

### 管理者権限
- 全機能にアクセス可能
- ユーザーの登録・削除・権限変更が可能
- viewerのディレクトリの更新をサーバー側に指示することができる

### 一般ユーザー権限
- 基本機能（ビューアー、メモ）にアクセス可能
- ユーザー管理機能にはアクセス不可

### 初回起動時
- 初回起動時は誰でも管理者アカウントを作成可能
- 初回ユーザーは自動的に管理者権限を取得

### セッションとログイン試行
- JWTはHttpOnly・有効期限付きCookieで保持し、パスワード変更、削除、昇格、降格、ログアウトでは対象ユーザーの全セッションを無効化します。
- 状態変更APIはCSRFトークンと許可Originを検証します。ログアウトは期限切れ・失効済みCookieに対しても冪等です。
- ログイン失敗の待機時間は`username`と接続元IPの組み合わせごとに指数的に増加します。状態は永続化せず、成功またはユーザー削除でリセットします。
- 管理者はユーザーを登録・削除・昇格・降格できます。管理者は少なくとも1人残し、自分自身の削除・降格は別の管理者がいる場合だけ可能です。

### メモの保存規則
- 個人メモはユーザーごとの領域に保存し、領域内のsymlinkは扱いません。保存とrenameは一時ファイルからのatomic renameで行います。
- 共用メモと承認キューはメモリ上だけに存在し、サーバー再起動で消えます。管理者の変更はすぐ反映されます。一般ユーザーは、作成者ごとのタイトルと本文の合計が`SHARED_MEMO_AUTO_APPROVAL_LIMIT_BYTES`以下なら承認なしで保存でき、超える変更は管理者の承認後に反映されます。この値は`param.json`でbyte単位に必ず指定し、`0`では常に承認が必要です。承認待ちの内容はブラウザーのIndexedDBに一時保存されます。下書きは最初の保存から7日後にメモ画面へのアクセス時に削除します。保存日時がない下書きは、最初に確認した日から7日後に削除します。管理者は画面上部の通知またはユーザー管理画面から承認キューを確認できます。
- 共用メモと承認申請には意図的にサイズ上限を設けません。
- Viewer検索と個人メモ検索の式は反復処理で解析・評価し、括弧の深さに応じてC++コールスタックを消費しません。

## トラブルシューティング

### 認証エラーが発生する場合
1. ユーザー名とパスワードが正しいか確認
2. 認証Cookieが期限切れになっていないか確認
3. ブラウザがCookieを受け入れているか確認
4. ユーザーが正しく登録されているか確認

### ユーザー管理エラーが発生する場合
1. 管理者権限でログインしているか確認
2. 対象ユーザーが存在するか確認
3. 管理者の降格・削除では、別の管理者が少なくとも1人残るか確認

### コンパイルエラーが発生する場合
1. 必要なライブラリ（OpenSSL）がインストールされているか確認
2. C++26対応のコンパイラを使用しているか確認

### デザインが正しく表示されない場合
1. ブラウザがCSS GridとFlexboxをサポートしているか確認
2. JavaScriptが有効になっているか確認
3. `/static/`のCSS・JavaScriptが最新版として配信されているか確認

## 技術仕様

### バックエンド
- **言語**: C++26
- **Webフレームワーク**: CrowCpp/nginx
- **認証**: HttpOnly Cookieに保持するJWTとサーバー側セッション世代
- **データ保存**: JSONファイル
- **暗号化**: OpenSSL

### フロントエンド
- **HTML5**: セマンティックマークアップ
- **CSS3**: Grid、Flexbox、カスタムプロパティ
- **JavaScript**: ES6+、Fetch API
- **外部依存**: 外部フォント・アイコンCDNに依存しない

### レスポンシブデザイン
- **デスクトップ**: 1200px以上
- **タブレット**: 768px - 1199px
- **モバイル**: 767px以下

## 注意事項
- 認証情報はHttpOnly Cookieで管理されます。Cookieを削除した場合や期限切れ・権限変更後は再ログインが必要です
- Cookieを使う状態変更リクエストにはCSRFトークンと許可Originの検証が行われます
- 定期的にパスワードを変更することを推奨します
- 管理者アカウントは適切に管理し、不要なユーザーは削除してください
- ユーザー情報は設定されたユーザーストアファイルに保存されます
- メディアファイルは適切なディレクトリ構造で管理してください

## ライセンス

このプロジェクトはMITライセンスの下で公開されています。詳細は [LICENSE](LICENSE) ファイルを参照してください。

## 開発者向け
設計は<a href="./doc/arch/index.md">doc/arc</a>へ．  
命名規則などのコーディング規約は<a href="./doc/code.md">コーディング規約</a>へ．
