# TODO - Known Issues and Improvements

*Last updated: 2026-12-14*

No known issues. All items have been addressed.

## Completed

- [x] 2026-12-14 — re-verified the event list against the live docs after a
      registry freshness check flagged `events-removed`. The webhooks resource
      page documents six event types (`post_call_transcription`,
      `voice_removal_notice`, `voice_removal_notice_withdrawn`, `voice_removed`,
      `flows_generation`, `flows_template_run`); `post_call_audio` and
      `call_initiation_failure` are documented on the post-call-webhooks page,
      `speech_to_text_transcription`/`webhook_error` on the batch
      speech-to-text webhooks page, and `convai_alerting_notification` on the
      agent alerts page. No dubbing-specific event and no
      `post_call_unredacted_transcription_otel` variant appears on any of those
      surfaces — this skill never documented them, so nothing was deprecated
      here. Added the missing `flows_template_run` and
      `convai_alerting_notification` rows to SKILL.md, which `references/overview.md`
      already carried.

- [x] Fixed event types to match ElevenLabs official documentation:
  - `post_call_transcription`
  - `voice_removal_notice`
  - `voice_removal_notice_withdrawn`
  - `voice_removed`
- [x] Updated all three frameworks (Express, Next.js, FastAPI)
- [x] Updated setup.md documentation to list correct events
- [x] All tests pass (Express 8/8, Next.js 7/7, FastAPI 8/8)
