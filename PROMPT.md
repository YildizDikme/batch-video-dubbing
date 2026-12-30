# Prompt

Videoda Claude Code'a gönderdiğim prompt. Yalnız çekim planımı içeren 9. bölümü çıkardım. Kendi projen için GitHub adreslerini, ürün adını, video adlarını ve dilleri değiştir.

The prompt I sent to Claude Code in the video. I only removed section 9, my filming plan. For your own project, change the GitHub addresses, the product name, the video names and the languages.

~~~text
Build a Real Zeyvola × BytePlus ModelArk Enterprise Localization Workflow
You are my senior full-stack engineer and creative developer.
I am a software developer and YouTube creator producing a sponsored technical demonstration for BytePlus ModelArk and Seed Audio 1.5.
We have already prepared the source video assets. Your job is to use those existing assets to build and validate a real Node.js batch localization workflow.
This must be a working implementation, not a mockup or simulated API demonstration.
1. Mandatory GitHub media source — use this repository
Primary media repository:
https://github.com/YildizDikme/zeyvola-localization-media
You MUST use the actual videos from this repository as the source material. This is not optional.
Do not create replacement videos, use stock footage, generate alternative promotional content, or restart the Remotion production process.
First:

* Open and inspect the entire media repository.
* Identify the three existing Zeyvola source videos.
* Download the actual video files from the repository or its linked release assets.
* Verify their filenames, durations, resolutions, frame rates, audio tracks and spoken languages using FFprobe.
* Confirm that each source contains suitable English narration for Seed Audio 1.5 translation.
* Reuse the existing footage and preserve the original visual presentation.
* Do not modify the original files in GitHub.

The three expected source categories are:

1. Product Introduction — `01_product_intro.mp4`
2. Feature Walkthrough — `02_feature_release.mp4`
3. Corporate Training — `03_corporate_training.mp4`

Use the actual filenames found in the repository. Do not assume the filenames match these examples.
The videos have already been prepared and uploaded. Do not regenerate them with Remotion.
If any source is 4K, produce a high-quality 1080p processing copy only when required by the BytePlus API specifications. Preserve the original source files.
If a video is missing, inaccessible, or does not contain valid English speech, report the exact problem. Do not silently replace it.
Important: The GitHub repository is the mandatory source of truth for all media assets in this project.
2. Verify the original Zeyvola product
Original application repository:
https://github.com/YildizDikme/zeyvola-screen-recorder
Inspect this repository in read-only mode to verify Zeyvola's actual functionality and branding.
Zeyvola is my screen recording and video editing application.
Its features include screen recording, automatic zoom, camera layouts, privacy masking and video exports.
Only describe or demonstrate features supported by the actual application.
Do not modify the original Zeyvola repository.
Keep the localization workflow in a separate production workspace.
3. Make GitHub video assets accessible to BytePlus
The BytePlus API cannot directly read local filesystem paths.
We are using GitHub as the source of the video assets.
Implement this correctly:

1. Identify the real videos in `zeyvola-localization-media`.
2. Resolve actual downloadable video URLs.
3. Ensure the URLs point to video content, not GitHub HTML preview pages.
4. Verify that the assets can be downloaded over HTTPS without interactive authentication.
5. Check media compatibility, file sizes and resolution against current BytePlus requirements.
6. Use these verified assets as the sources for the ModelArk requests.

If GitHub's raw or release asset URLs cannot be consumed directly by the API, clearly explain the technical reason.
Prepare a compatible hosting or transfer procedure while retaining the GitHub videos as the original source assets.
Do not fabricate successful downloads or API responses.
Do not upload my source material to an unrelated public service without explicit authorization.
4. Integrate the real BytePlus ModelArk API
Official documentation:
https://ai.byteplus.com/ark/region:ap-southeast-1/docs/seed-audio-1-5
Expected model:
`dola-seed-audio-1-5-261128`
Expected endpoint:
`https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations`
Read the current official documentation before implementation.
Use the documented video translation and dubbing functionality.
Important configuration:

* Video input with `role: "dubbing_video"`
* Target language through `dubbing_config.target_language`
* Request the supported dubbed-video and subtitle output artifacts
* Use terminology/glossary configuration to preserve the product name "Zeyvola"

Our target languages are:

* Turkish — `tr`
* German — `de`
* Latin American Spanish — `es-MX`

Expected result: 3 source videos × 3 target languages = 9 localized videos.
Use the actual official API request and response schemas.
Do not invent API endpoints, parameters, asynchronous Task IDs or polling behavior.
5. Build the Node.js batch automation
Create or complete the following files in the separate workspace:
`batch-manifest.json`
This is the task configuration file.
It must list:

* The three actual GitHub source videos
* Their verified downloadable source URLs
* Their filenames and identifiers
* The three target languages

The manifest must make it possible to add future videos without rewriting the application logic.
`.env.example`
Provide a safe environment configuration template:
`ARK_API_KEY=your_placeholder_key`
Never include a real API key.
Do not print, log, commit, expose or request that I paste my API key into the conversation.
`localize-batch.js` or `localize-batch.mjs`
This is the main automation script.
It must:

* Read the manifest.
* Prepare the nine localization requests.
* Authenticate through the environment configuration.
* Submit genuine BytePlus ModelArk API calls.
* Respect the documented maximum of five simultaneous synchronous requests.
* Implement reliable timeouts, retries and error handling.
* Record request IDs and actual results.
* Download completed dubbed videos and subtitle files.
* Save structured JSON execution logs.

Organize the finished outputs into:

* `deliverables/tr/`
* `deliverables/de/`
* `deliverables/es-MX/`

Save generated assets promptly before temporary API output URLs expire.
Also create clear setup instructions in the README.
6. Validate the actual workflow
First examine any existing code, execution logs and successful outputs in the current workspace.
Do not repeat API calls if equivalent valid results already exist.
If no valid results exist:

1. Complete a dry run without billable API calls.
2. Prepare one real English-to-Turkish validation request.
3. Leave any credential-bearing execution to me.
4. After the real validation succeeds, prepare the remaining eight jobs.
5. Verify the downloaded files and their integrity.

Do not fake API responses, video outputs or successful status messages.
Use real processing records only.
7. Verify the nine localized videos
Prepare an easy-to-review comparison showing the actual English sources alongside their translated versions.
Evaluate:

* Translation accuracy
* Natural speech
* Voice consistency
* Timing synchronization
* Background music and sound effects
* Consistent use of the Zeyvola product name
* Audio and video integrity

Explicitly document any problems.
Do not claim that audio dubbing automatically translates UI text embedded in the original video.
8. Measure real execution time and cost
Collect:

* Successful API requests
* Failed requests
* Retry counts
* Processing time
* Source video durations
* API usage information
* Verified billing information, if accessible
* Average actual cost per localized output

Never fabricate costs, performance benchmarks or percentage savings.
If an actual billing amount cannot be verified, report it as unavailable.
10. Quality and execution requirements

* Use the existing GitHub media repository directly.
* Do not generate the three source videos again.
* Do not modify either existing GitHub repository.
* Do not use fake API responses.
* Do not expose secrets.
* Do not silently fall back to unrelated assets.
* Run all available non-billable checks and tests.
* Report blockers clearly.
* Keep terminal output readable for screen recording.
* Preserve completed work instead of unnecessarily rebuilding it.
* Do not execute credential-bearing or billable API calls on my behalf. Prepare them for me to run securely.

Start now
Begin by inspecting:
https://github.com/YildizDikme/zeyvola-localization-media
List the three actual video assets and report their technical specifications.
Then inspect the existing local workspace and continue the implementation from its current state.
Reuse all valid completed work.
Your priority is to finish the real BytePlus ModelArk localization pipeline using my existing GitHub videos, not to recreate the media.
Communicate your progress, implementation decisions and blockers to me in Turkish.
Complete all available non-billable work without asking unnecessary questions.
~~~
