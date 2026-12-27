# Handwriting Studio

A local handwriting workspace for building sample profiles, importing capture sheets, and generating handwritten PNG previews and A4 PDFs.

## MERN stack

- **MongoDB** stores handwriting profiles, samples, and document details.
- **Express** provides the API for profiles, rendering, and downloads.
- **React** is the browser workspace for collecting samples and creating assignments.
- **Node.js** runs the API and generation code.

Vite builds the interface. Sharp, OpenCV.js, and PDFKit support image and PDF output.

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

## Use and test generation

1. Open **Character Upload** and create or select a profile.
2. Add at least one usable sample for each character you plan to render. For a paper sheet, choose **Import printed sheets**, download the A4 template, fill it in, photograph each page separately, and import all three photos together. Keep the four corner markers visible.
3. Open **Assignment Editor**, enter a title and text, and select the profile.
4. Click **Preview PNG** to check the line. Click **Download PNG** beneath the preview to save it.
5. Click **Generate A4 PDF**. After it renders, click **Download PDF**. You can reopen saved PDFs from **Documents**.

For a quick render, try `the hand is on the page` after saving samples for its 11 distinct lowercase letters. The app reports missing characters instead of drawing a substitute.

To check the project from the repository root, run `npm test`, `npm run build`, and `npm run smoke`.

## Template and output examples

The files are in [`examples/`](examples/). See the [demo assets guide](docs/demo-assets.md) for details. Open the full [blank capture sheet](examples/handwriting-template-3-lines.pdf) or [generated assignment PDF](examples/generated-assignment-demo.pdf).

[![Blank capture sheet preview, page 1 of 3](examples/handwriting-template-preview.png)](examples/handwriting-template-3-lines.pdf)

[![Single-line handwriting preview](examples/sentence-output.png)](examples/sentence-output.png)

[![Generated assignment excerpt](examples/assignment-output-excerpt.png)](examples/generated-assignment-demo.pdf)

## Command line

Generate capture sheets or render a line from a saved profile:

```sh
node backend/src/cli.js template --output output/handwriting-template.pdf
node backend/src/cli.js template --sheet letters-words --output output/letters.pdf
node backend/src/cli.js render --profile-id 1 --text "the hand is on the page" --seed 42 --x-height 32 --overlap 1 --output output/sentence.png
```

## Local data and uploads

User samples, generated documents, databases, temporary files, and build output are excluded by `.gitignore`. The blank capture sheet and sanitized examples under `examples/` are for documentation; the app does not load them. The app binds to localhost by default.

## Project structure

```text
backend/       Express API, image processing, rendering, and tests
frontend/      React interface and Vite configuration
docs/          Usage notes and sample artifacts
examples/      Blank capture sheet and generated output previews
scripts/       Development launcher and smoke check
storage/       Local profiles, samples, documents, and database files (ignored)
output/        Local exports and examples (ignored)
```
