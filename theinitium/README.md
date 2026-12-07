# Initium article clipper

This userscript extracts an article from [端传媒](https://theinitium.com/) using the site's dedicated DOM structure, creates the project's Markdown format, and uploads it directly to the private `863056768/instapaper-inbox` repository.

## Install

1. Open the userscript file in this directory in Tampermonkey and install it.
2. Open a 端传媒 article.
3. Run **Initium Article to Markdown Extractor** from Tampermonkey's context menu.
4. On the first run, paste a fine-grained GitHub PAT when prompted.

The script keeps the PAT in Tampermonkey's private script storage using `GM_setValue`; it is not embedded in the script or written to the page. The Tampermonkey menu command **设置 Instapaper 上传 Token** can replace it later.

## Token

Create a fine-grained PAT restricted to `863056768/instapaper-inbox` with **Contents: Read and write** permission. No access to the main archive repository is needed by the userscript.

## Upload flow

Each invocation creates a new UUID-named file under `inbox/theinitium/` using GitHub's Contents API. The inbox workflow sends a small dispatch notification to the main archive repository. The importer derives the final article slug from the Markdown `source_url` and writes it under `src/content/posts/theinitium/`; an existing article with that slug is replaced.

After upload, the existing main-repository image archiver handles image downloads, R2 uploads, Markdown fallback metadata, and the normal Cloudflare Workers deployment.

The userscript does not need to read or update existing inbox files, and it does not need the main repository's token or R2 credentials.
