// The voice transport never calls the agent or commerce API. Audio is transient.
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const formats = {
  "audio/webm": { ext: "webm", valid: (b: Buffer) => b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])) },
  "audio/ogg": { ext: "ogg", valid: (b: Buffer) => b.toString("ascii",0,4)==="OggS" },
  "audio/mp4": { ext: "m4a", valid: (b: Buffer) => b.toString("ascii",4,8)==="ftyp" },
  "audio/wav": { ext: "wav", valid: (b: Buffer) => b.toString("ascii",0,4)==="RIFF" && b.toString("ascii",8,12)==="WAVE" },
} as const;
export class VoiceError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export function audioFormat(contentType: string) {
  const mime = contentType.split(";")[0].trim().toLowerCase();
  return Object.hasOwn(formats,mime) ? mime as keyof typeof formats : undefined;
}
export async function transcribeVoice(input: Buffer, contentType: string, language: unknown, key: string | undefined, signal: AbortSignal, transport: typeof fetch = fetch) {
  const mime = audioFormat(contentType);
  if (!mime) throw new VoiceError(415,"Unsupported recording format. Try another browser or type your request.");
  if (!Buffer.isBuffer(input) || input.length < 16 || !formats[mime].valid(input)) throw new VoiceError(400,"Invalid or empty audio recording.");
  if (input.length > MAX_AUDIO_BYTES) throw new VoiceError(413,"Recording is too large. Try a shorter message.");
  if (language !== undefined && language !== "en" && language !== "hi" && language !== "auto") throw new VoiceError(400,"Unsupported transcription language.");
  if (!key?.trim()) throw new VoiceError(503,"Recorded transcription is not configured. Use browser dictation or type.");
  const form = new FormData();
  form.append("file",new Blob([new Uint8Array(input)],{type:mime}),"recording."+formats[mime].ext);
  form.append("model","whisper-large-v3-turbo");
  form.append("response_format","json");
  form.append("temperature","0");
  if (language === "en" || language === "hi") form.append("language",language);
  try {
    const response = await transport("https://api.groq.com/openai/v1/audio/transcriptions", {
      method:"POST", headers:{Authorization:"Bearer "+key}, body:form,
      signal:AbortSignal.any([signal,AbortSignal.timeout(25_000)]),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(()=>undefined);
      if (response.status===429) throw new VoiceError(429,"Transcription is busy. Wait a moment and try again.");
      if (response.status===400 || response.status===422) throw new VoiceError(422,"This recording could not be transcribed. Try recording again.");
      throw new VoiceError(503,"Transcription service is temporarily unavailable.");
    }
    const result:unknown = await response.json();
    const value = result && typeof result==="object" && "text" in result ? result.text : null;
    if (typeof value!=="string") throw new VoiceError(503,"Transcription service returned an invalid response.");
    const transcript=value.trim();
    if (!transcript) throw new VoiceError(422,"No speech detected. Try again or type your request.");
    return {text:transcript.slice(0,2000),truncated:transcript.length>2000};
  } catch(error) {
    if (error instanceof VoiceError) throw error;
    throw new VoiceError(503,"Transcription could not finish. Try again or type your request.");
  }
}
