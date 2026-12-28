# Releasing

People install the helper from a release tag, and `install.sh` checks each file against checksums it carries. So the tag, the links and the checksums have to move together.

1. Set the new version in `extension/manifest.json`.
2. Set `REF` in `install.sh` to `v` plus that version, and change the same tag in the install links in `extension/setup-help.js`, `README.md` (also in its `git clone` line and its Windows zip link, which no test checks), `docs/amo-listing.md` and the comments of `install.sh`. `test/release-pin.test.js` fails until they all match.
3. Run `npm run pin:installer`. While the new tag does not exist yet it takes the checksums from the files in `host/`; once it exists, from the files at that tag.
4. Add the changes to `CHANGELOG.md` and to the version notes in `docs/amo-listing.md`.
5. If colours changed, run `npm run states` and take the store screenshots again: `node tools/shoot.js docs/screenshots/2.0 store-1-healthy-dark …`.
6. Run `npm run check:all`. It needs a real Firefox.
7. Merge, then tag that commit straight away. Until the tag exists, the install links on `main` answer 404.
8. Run `npm run build` from the tag and upload the zip to the existing listing on addons.mozilla.org. Never create a second listing: installed copies follow the add-on ID.
9. Make a GitHub release from the tag, with the same zip and notes.

Never change the add-on ID `battery-theme@willy.dev`, the native host name `com.williamricchiuti.batterytheme`, or the install folders called `battery-theme`. Installed copies stop working if you do.

`host/` can change on `main` between releases. The checksums stay those of the last release, because that is what the install command downloads.
