# Handwriting Studio

A local handwriting workspace for building sample profiles, importing capture sheets, and generating handwritten PNG previews and A4 PDFs.

## Stack

- React and Vite for the browser interface
- Node.js and Express for the API
- MongoDB for profiles and sample metadata
- Sharp and OpenCV.js for image processing
- PDFKit for PDF generation

## Requirements

- Node.js 22.13 or newer
- npm
- MongoDB, or an internet connection for the managed local MongoDB option

## Quick start

Install dependencies and start the development servers from the project root:

```sh
npm run setup
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The API runs on port 8000 by default.

When `MONGODB_URI` is empty, the API starts a managed local database. Its files stay in `storage/mongo`; the database binary is downloaded into `.cache/mongodb` on first start. You can use an existing MongoDB server by copying `.env.example` to `.env` and setting `MONGODB_URI`.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | API port |
| `MONGODB_URI` | empty | MongoDB connection string; empty selects the managed local database |
| `MONGODB_DB` | `handwriting_studio` | MongoDB database name |
| `HANDWRITING_STORAGE_DIR` | `storage` | Directory for sample images, generated documents, and managed database files |
| `MONGOMS_VERSION` | `7.0.14` | Version used by the managed local database |

The API loads values from the root `.env` file when it exists. Environment variables already set by the shell take precedence.

## Commands

| Command | Description |
| --- | --- |
| `npm run setup` | Install backend and frontend dependencies |
| `npm run dev` | Start the API and Vite development server |
| `npm start` | Start the API serving the built frontend |
| `npm run build` | Build the frontend into `frontend/dist` |
| `npm test` | Run backend tests |
| `npm run smoke` | Check that the API and frontend proxy start correctly |

For a built local app, run `npm run build`, then `npm start`, and open [http://127.0.0.1:8000](http://127.0.0.1:8000).

## Features

- Create handwriting profiles and upload multiple samples per character
- Review, crop, replace, and manage saved samples
- Generate capture sheets and import completed sheets
- Preview assignments as PNG images
- Generate and save A4 handwriting PDFs
- Use exact saved word samples when available, then fall back to character samples
- Import an existing SQLite database from `storage/studio.sqlite3` at first startup

## Example artifacts

The [demo assets guide](docs/demo-assets.md) explains the blank capture sheet and generated document example. The image below shows a single-line handwriting preview:

![Generated handwriting preview](docs/assets/sentence-output.png)

- [Blank three-line capture sheet (PDF)](docs/assets/handwriting-template-3-lines.pdf)
- [Generated assignment example (PDF)](docs/assets/generated-assignment-demo.pdf)

## Command line

Generate capture sheets or render a line from a saved profile:

```sh
node backend/src/cli.js template --output output/handwriting-template.pdf
node backend/src/cli.js template --sheet letters-words --output output/letters.pdf
node backend/src/cli.js render --profile-id 1 --text "the hand is on the page" --seed 42 --x-height 32 --overlap 1 --output output/sentence.png
```

## Local data and uploads

User samples, generated documents, databases, temporary files, and build output are excluded by `.gitignore`. The blank capture sheet and examples under `docs/assets` are documentation artifacts; the generated assignment is a sanitized copy with identifying details removed. The app does not load these files. The app binds to localhost by default.

## Project structure

```text
backend/       Express API, image processing, rendering, and tests
frontend/      React interface and Vite configuration
docs/          Usage notes and sample artifacts
scripts/       Development launcher and smoke check
storage/       Local profiles, samples, documents, and database files (ignored)
output/        Local exports and examples (ignored)
```
