#!/usr/bin/env bash
# Generates public/names.json: every name valid in typst math, as mathed--load-names does.
set -e
cd "$(dirname "$0")/.."
d=$(mktemp -d)
echo '#metadata(dictionary(sym).keys() + dictionary(math).keys()) <k>' > $d/n.typ
typst query $d/n.typ '<k>' --field value --one > public/names.json
rm -rf $d
echo "wrote public/names.json: $(bun -e 'console.log(JSON.parse(require("fs").readFileSync("public/names.json","utf8")).length)') names"
