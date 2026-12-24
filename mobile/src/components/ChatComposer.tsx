/**
 * Shared Nothing OS Chat Composer with:
 * - Native Android/iOS Voice Dictation (`#7`, `expo-speech-recognition`) with live interim preview
 * - Bounded Photo & Document attachments (<= 3 files, <= 1.5 MB per file)
 * - Optional `@mention` quick-pick bar for Group Channels
 * - Live `Stop` generation pill & Offline Outbox cue
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import {
  FileText,
  Image as ImageIcon,
  Mic,
  MicOff,
  Paperclip,
  Send,
  Square,
  X,
} from 'lucide-react-native';
import type { MobileAttachmentInput } from '../../../shared/mobile-protocol';
import {
  filterMentionCandidates,
  insertMentionToken,
  type MentionCandidate,
} from '../lib/mentions';
import { MONO_FONT, type NothingPalette } from '../theme/tokens';

const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_BYTES = 1536 * 1024; // 1.5 MiB

export interface ChatComposerProps {
  placeholder: string;
  palette: NothingPalette;
  bottomInset?: number;
  offline?: boolean;
  readOnly?: boolean;
  streaming?: boolean;
  allowAttachments?: boolean;
  mentionMembers?: MentionCandidate[];
  onSend: (content: string, attachments: MobileAttachmentInput[]) => Promise<void> | void;
  onStop?: () => void;
}

async function readUriAsBase64(uri: string): Promise<string> {
  const resp = await fetch(uri);
  const blob = await resp.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

export function ChatComposer({
  placeholder,
  palette,
  bottomInset = 0,
  offline = false,
  readOnly = false,
  streaming = false,
  allowAttachments = true,
  mentionMembers,
  onSend,
  onStop,
}: ChatComposerProps) {
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<MobileAttachmentInput[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const preVoiceDraftRef = useRef('');

  useSpeechRecognitionEvent('result', (event) => {
    const transcript = event.results?.[0]?.transcript?.trim() ?? '';
    if (!transcript) return;
    if (event.isFinal) {
      const base = preVoiceDraftRef.current.trim();
      const merged = base ? `${base} ${transcript}` : transcript;
      setDraft(merged);
      preVoiceDraftRef.current = merged;
      setInterimTranscript('');
    } else {
      setInterimTranscript(transcript);
    }
  });

  useSpeechRecognitionEvent('end', () => {
    setListening(false);
    setInterimTranscript('');
  });

  useSpeechRecognitionEvent('error', (event) => {
    setListening(false);
    setInterimTranscript('');
    if (event.error === 'not-allowed') {
      setNotice('Microphone permission is needed for Voice Dictation.');
    } else if (event.error === 'service-not-allowed' || event.error === 'language-not-supported') {
      setNotice('On-device speech recognition is unavailable on this device.');
    } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
      setNotice(event.message || 'Voice dictation could not start.');
    }
  });

  const mentionSuggestions = useMemo(() => {
    if (!mentionMembers || mentionMembers.length === 0) return [];
    return filterMentionCandidates(draft, mentionMembers);
  }, [draft, mentionMembers]);

  const toggleVoiceDictation = async () => {
    if (readOnly) return;
    setNotice(null);

    if (listening) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        // Ignore
      }
      setListening(false);
      setInterimTranscript('');
      void Haptics.selectionAsync().catch(() => {});
      return;
    }

    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        setNotice('Allow microphone access to dictate messages by voice.');
        return;
      }
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
        setNotice('Android speech recognition service is not installed on this device.');
        return;
      }
      preVoiceDraftRef.current = draft;
      setInterimTranscript('');
      setListening(true);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      ExpoSpeechRecognitionModule.start({
        lang: 'en-US',
        interimResults: true,
        continuous: false,
      });
    } catch {
      setListening(false);
      setNotice('Voice dictation is unavailable in this environment.');
    }
  };

  const handlePickPhoto = async () => {
    setAttachMenuOpen(false);
    setNotice(null);
    if (attachments.length >= MAX_ATTACHMENTS) {
      setNotice(`Attach up to ${MAX_ATTACHMENTS} files per message.`);
      return;
    }
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        base64: true,
        quality: 0.72,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      const b64 = asset.base64 ?? (await readUriAsBase64(asset.uri));
      const approxBytes = Math.floor((b64.length * 3) / 4);
      if (approxBytes > MAX_ATTACHMENT_BYTES) {
        setNotice('Photo exceeds 1.5 MB mobile transfer limit.');
        return;
      }
      const name = asset.fileName || `photo-${Date.now()}.jpg`;
      setAttachments((prev) => [
        ...prev,
        {
          name,
          mimeType: asset.mimeType || 'image/jpeg',
          dataBase64: b64,
        },
      ]);
    } catch {
      setNotice('Could not attach photo.');
    }
  };

  const handlePickDocument = async () => {
    setAttachMenuOpen(false);
    setNotice(null);
    if (attachments.length >= MAX_ATTACHMENTS) {
      setNotice(`Attach up to ${MAX_ATTACHMENTS} files per message.`);
      return;
    }
    try {
      const res = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      if (asset.size && asset.size > MAX_ATTACHMENT_BYTES) {
        setNotice('File exceeds 1.5 MB mobile transfer limit.');
        return;
      }
      const b64 = await readUriAsBase64(asset.uri);
      const approxBytes = Math.floor((b64.length * 3) / 4);
      if (approxBytes > MAX_ATTACHMENT_BYTES) {
        setNotice('File exceeds 1.5 MB mobile transfer limit.');
        return;
      }
      setAttachments((prev) => [
        ...prev,
        {
          name: asset.name || `document-${Date.now()}`,
          mimeType: asset.mimeType || 'application/octet-stream',
          dataBase64: b64,
        },
      ]);
    } catch {
      setNotice('Could not attach document.');
    }
  };

  const displayedDraft =
    listening && interimTranscript
      ? `${preVoiceDraftRef.current.trim() ? `${preVoiceDraftRef.current.trim()} ` : ''}${interimTranscript}`
      : draft;

  const canSend =
    !readOnly &&
    !sending &&
    (displayedDraft.trim().length > 0 || attachments.length > 0);

  const handleSend = async () => {
    const textToSend = displayedDraft.trim();
    if (!canSend) return;
    if (listening) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        // Ignore
      }
      setListening(false);
      setInterimTranscript('');
    }
    const pendingAttachments = [...attachments];
    setDraft('');
    preVoiceDraftRef.current = '';
    setAttachments([]);
    setNotice(null);
    setSending(true);
    try {
      await onSend(textToSend, pendingAttachments);
    } catch (err) {
      setDraft(textToSend);
      setAttachments(pendingAttachments);
      setNotice(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <View
      style={[
        styles.wrapper,
        {
          backgroundColor: palette.surface,
          borderTopColor: palette.borderSubtle,
          paddingBottom: Math.max(10, bottomInset + 6),
        },
      ]}
    >
      {/* Listening indicator */}
      {listening ? (
        <View
          style={[
            styles.banner,
            { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
          ]}
        >
          <View style={[styles.pulseDot, { backgroundColor: palette.danger }]} />
          <Text style={[styles.bannerText, { color: palette.dangerInk }]} numberOfLines={1}>
            LISTENING · {interimTranscript || 'Speak now, tap mic to stop'}
          </Text>
        </View>
      ) : null}

      {/* Inline status / error notice */}
      {notice ? (
        <View
          style={[
            styles.banner,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <Text style={[styles.noticeText, { color: palette.fgSecondary }]}>{notice}</Text>
          <Pressable onPress={() => setNotice(null)} hitSlop={8}>
            <X size={14} color={palette.fgMuted} />
          </Pressable>
        </View>
      ) : null}

      {/* Offline queue reminder */}
      {offline && !readOnly ? (
        <Text style={[styles.offlineHint, { color: palette.fgMuted }]}>
          OFFLINE · MESSAGES QUEUE LOCALLY AND SEND AUTOMATICALLY ON RECONNECT
        </Text>
      ) : null}

      {/* Read-only scope notice */}
      {readOnly ? (
        <Text style={[styles.offlineHint, { color: palette.dangerInk }]}>
          READ-ONLY PHONE · RE-PAIR WITH FULL CONTROL TO SEND MESSAGES
        </Text>
      ) : null}

      {/* Group Channel @mention quick-pick strip */}
      {mentionSuggestions.length > 0 && !readOnly ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
          keyboardShouldPersistTaps="handled"
        >
          {mentionSuggestions.map((m) => (
            <Pressable
              key={m.id}
              onPress={() => setDraft((prev) => insertMentionToken(prev, m.name))}
              style={[
                styles.mentionChip,
                { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
              ]}
            >
              <Text style={[styles.mentionChipText, { color: palette.fgPrimary }]}>@{m.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {/* Pending attachment chips */}
      {attachments.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {attachments.map((att, idx) => (
            <View
              key={`${att.name}-${idx}`}
              style={[
                styles.attachChip,
                { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
              ]}
            >
              <FileText size={12} color={palette.fgSecondary} />
              <Text style={[styles.attachName, { color: palette.fgPrimary }]} numberOfLines={1}>
                {att.name}
              </Text>
              <Pressable
                onPress={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                hitSlop={6}
              >
                <X size={12} color={palette.fgMuted} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}

      {/* Inline attachment picker strip */}
      {attachMenuOpen && allowAttachments && !readOnly ? (
        <View style={styles.attachMenu}>
          <Pressable
            onPress={() => void handlePickPhoto()}
            style={[
              styles.attachOption,
              { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
            ]}
          >
            <ImageIcon size={14} color={palette.fgPrimary} />
            <Text style={[styles.attachOptionText, { color: palette.fgPrimary }]}>Photo</Text>
          </Pressable>
          <Pressable
            onPress={() => void handlePickDocument()}
            style={[
              styles.attachOption,
              { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
            ]}
          >
            <FileText size={14} color={palette.fgPrimary} />
            <Text style={[styles.attachOptionText, { color: palette.fgPrimary }]}>Document</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Main composer bar */}
      <View style={styles.inputRow}>
        {allowAttachments ? (
          <Pressable
            onPress={() => setAttachMenuOpen((o) => !o)}
            disabled={readOnly}
            accessibilityLabel="Attach photo or file"
            style={[
              styles.iconBtn,
              {
                backgroundColor: attachMenuOpen ? palette.subtle : palette.surface2,
                borderColor: palette.borderSubtle,
                opacity: readOnly ? 0.45 : 1,
              },
            ]}
          >
            <Paperclip size={18} color={palette.fgPrimary} />
          </Pressable>
        ) : null}

        <TextInput
          value={displayedDraft}
          onChangeText={(txt) => {
            setDraft(txt);
            preVoiceDraftRef.current = txt;
          }}
          placeholder={placeholder}
          placeholderTextColor={palette.fgMuted}
          editable={!readOnly}
          multiline
          maxLength={4000}
          style={[
            styles.input,
            {
              backgroundColor: palette.surface2,
              borderColor: listening ? palette.dangerBorder : palette.borderSubtle,
              color: palette.fgPrimary,
            },
          ]}
        />

        {/* Native Voice Dictation (#7) Mic button */}
        <Pressable
          onPress={() => void toggleVoiceDictation()}
          disabled={readOnly}
          accessibilityLabel={listening ? 'Stop voice dictation' : 'Start voice dictation'}
          style={[
            styles.iconBtn,
            {
              backgroundColor: listening ? palette.danger : palette.surface2,
              borderColor: listening ? palette.danger : palette.borderSubtle,
              opacity: readOnly ? 0.45 : 1,
            },
          ]}
        >
          {listening ? (
            <MicOff size={18} color="#FFFFFF" />
          ) : (
            <Mic size={18} color={palette.fgPrimary} />
          )}
        </Pressable>

        {streaming && onStop ? (
          <Pressable
            onPress={onStop}
            accessibilityLabel="Stop reply"
            style={[styles.sendBtn, { backgroundColor: palette.danger }]}
          >
            <Square size={15} color="#FFFFFF" fill="#FFFFFF" />
          </Pressable>
        ) : (
          <Pressable
            onPress={() => void handleSend()}
            disabled={!canSend}
            accessibilityLabel="Send message"
            style={[
              styles.sendBtn,
              {
                backgroundColor: canSend ? palette.danger : palette.surface2,
                borderWidth: canSend ? 0 : 1,
                borderColor: palette.borderSubtle,
              },
            ]}
          >
            <Send size={16} color={canSend ? '#FFFFFF' : palette.fgMuted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 8,
    gap: 7,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
  },
  bannerText: {
    flex: 1,
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
  },
  noticeText: {
    flex: 1,
    fontSize: 12,
  },
  offlineHint: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.6,
    paddingHorizontal: 2,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 6,
  },
  mentionChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  mentionChipText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  attachChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: 180,
  },
  attachName: {
    fontSize: 11.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  attachMenu: {
    flexDirection: 'row',
    gap: 8,
  },
  attachOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  attachOptionText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 7,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 112,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontSize: 14.5,
    lineHeight: 20,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
