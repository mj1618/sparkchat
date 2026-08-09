#!/bin/bash
# Build the web app and publish it to the gh-pages branch (GitHub Pages).
set -euo pipefail
cd "$(dirname "$0")/.."
PK=$(grep -o 'pk_test_[A-Za-z0-9]*' web/.env.local)
cd web
VITE_BASE=/sparkchat/ VITE_CONVEX_URL=https://cheerful-elephant-965.convex.cloud \
  VITE_CLERK_PUBLISHABLE_KEY="$PK" npx vite build
cp dist/index.html dist/404.html
touch dist/.nojekyll
cd dist
rm -rf .git
git init -q -b gh-pages
git add -A
git commit -q -m "deploy"
git push -q -f https://github.com/mj1618/sparkchat.git gh-pages
rm -rf .git
echo "deployed: https://mj1618.github.io/sparkchat/"
