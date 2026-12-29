# このリポジトリ

競馬・競輪の予想記事を作り、本人の承認後にChrome拡張機能がnoteで公開する仕組み。使う人への返事は日本語で書く。

- 記事を作る・承認する・結果を記録するときは `.claude/skills/note-post/SKILL.md` に従う。
- 設計は `.internal/specs/2026-12-29-note-auto-post-design.md`。
- リポジトリは公開設定。承認前の原稿とメモは `drafts/` に置き、コミットしない。
- 拡張機能は標準ブランチの `queue.json` を読む。別のブランチで承認した記事は届かない。
- 変更後は `npm test`。`extension/` を変えたら `npm run test:browser` も実行する。
