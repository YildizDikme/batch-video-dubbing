# Batch Video Dubbing

**Dub a whole folder of videos into many languages with one command.**

[Setup](#setup) · [Try the samples](#try-the-samples) · [Your own videos](#your-own-videos) · [Limits](#limits) · [Prompt](PROMPT.md) · [Türkçe](README.tr.md)

**Seed Audio 1.5** on BytePlus ModelArk does the translation and the voice. This project takes over the repetitive part:

- It sends every video in every language and waits for the results.
- It tries again by itself after a temporary error.
- It downloads the dubbed videos and subtitles into one folder per language.
- It remembers what is finished, so the same video is not sent and paid for twice.

I made it for a YouTube video sponsored by BytePlus. For a single video, the ModelArk website is easier. This is for people who localize many videos regularly.

## Know before you start

| | |
| --- | --- |
| Speech in the video | **Must be English or Chinese.** Seed Audio 1.5 does not dub videos spoken in other languages yet. |
| Target languages | Turkish, German, Spanish, French, Japanese and others, 30 in total |
| Length | 4 seconds to 6 minutes |
| Size | 1080p and 200 MB at most, mp4 or mov |
| Price | $0.60 per minute (list price on 24 December 2026). A 30-second video in 3 languages is about $0.90. |

## Setup

You need [Node.js](https://nodejs.org) 22.19 or newer and FFmpeg (macOS: `brew install ffmpeg`, Windows: `winget install ffmpeg`).

```sh
git clone https://github.com/YildizDikme/batch-video-dubbing.git
cd batch-video-dubbing
npm install
```

1. Open [Model activation](https://ai.byteplus.com/ark/region:ap-southeast-1/openManagement) in the ModelArk console and activate **Dola-Seed-Audio-1.5**.
2. Create a key on the [API Key](https://ai.byteplus.com/ark/region:ap-southeast-1/apiKey) page.
3. Copy `.env.example` to `.env` and paste your key into it. Never share this file. Git already ignores it.

## Try the samples

```sh
npm run samples        # downloads three sample videos (56 MB)
npm run plan           # shows the jobs and the price, sends nothing
npm run localize       # shows the price, asks you, then sends
```

To start with a single job:

```sh
node localize-batch.js --videos 02_feature_release --languages tr
```

The results are in `deliverables/tr`, `deliverables/de` and `deliverables/es-MX`.

## Your own videos

1. **Put the videos into `media/source`.**
2. **Upload the same files to an address anyone can open.** ModelArk cannot see files on your computer, it downloads the video from that address. I used a public GitHub repository (GitHub accepts up to 100 MB per file).
3. **Write that address into `source.baseUrl` in `batch-manifest.json`.** For GitHub it looks like this: `https://raw.githubusercontent.com/USER/REPO/main`
4. **Run the whole folder:**

```sh
node localize-batch.js --input media/source
```

When a new video arrives, repeat steps 1 and 2 and run the same command. Finished videos are kept and only the new ones are sent. For one video, use `--input video.mp4`.

> Do not put an unpublished video on a public address. ModelArk has its own storage (TOS) for that: `"baseUrl": "tos://bucket/folder"`. When I tried it, only accounts with enterprise certification could open it.

### Change languages and special words

Everything is in `batch-manifest.json`:

- `languages`: the target languages. Add `"fr"` to the list for French, for example.
- `glossary`: words that need a fixed translation. Write the same word on both sides to keep a product name as it is.
- `source.language`: the language spoken in the videos, `en` or `zh`.
- `run.maxCostUsd`: nothing is sent when the estimate is above this.

## Commands

| Command | What it does |
| --- | --- |
| `npm run plan` | Shows files, jobs and price, sends nothing |
| `npm run check-inputs` | The same, and checks that the videos open from the internet |
| `npm run localize` | Sends the missing jobs of `batch-manifest.json`, asks first |
| `npm run verify` | Measures length, picture, loudness and product names |
| `npm run review` | Builds `review/index.html`, where you can listen to all languages side by side |
| `npm run report` | Sums up time, usage and list price |

`node localize-batch.js --help` lists every option. `--skip-blocked` leaves out videos with a problem and goes on. `--live` sends **without asking** and costs money.

## When something goes wrong

| Situation | What happens |
| --- | --- |
| The server is busy or fails | It tries again with growing pauses |
| The connection ends before the answer | It does not send again by itself, because you may already have been charged. Check the console, then use `--retry-unknown` |
| A download fails | The dubbing is not lost. The same command only downloads the files within 24 hours |
| A problem with the key or the balance | It stops before starting the remaining jobs |

## Limits

- Only the sound changes. **Lip movements and text inside the video stay the same.**
- Subtitles come as separate files, they are not burned into the video.
- Let someone who speaks the language listen before you publish. In my test one Spanish word was wrong, and the Turkish mixed formal and informal speech.
- It does not watch the folder on its own. You run the command.

## My result

On 24 December 2026 I dubbed three 30-second videos into three languages. With five requests at a time, **9 dubs took 3 minutes and 18 seconds** without an error. The list price was $2.69.

Claude Code wrote the code, and the prompt is in [PROMPT.md](PROMPT.md). You don't need Claude to run it: the code does the work, like any other program on your computer. After the version in the video I added folder support and fixed a few bugs.

## License

[MIT](LICENSE): use, change and share the code. The sample videos and the Zeyvola name are not covered by it.
