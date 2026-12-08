import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Paperclip, Send, Smile } from 'lucide-react';
import data from '@emoji-mart/data';
import Picker from '@emoji-mart/react';
import { useTheme } from '../../lib/theme';
import { uploadFile } from './chatShared';

export default function Composer({ onSend, placeholder = 'Message', autoFocus = false, compact = false }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [emoji, setEmoji] = useState(false);
  const [theme] = useTheme();
  const ref = useRef(null);
  const fileRef = useRef(null);
  const pickerRef = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  useEffect(() => {
    if (!emoji) return undefined;
    const close = (e) => { if (pickerRef.current && !pickerRef.current.contains(e.target)) setEmoji(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [emoji]);

  const submit = async (attachment) => {
    if ((!text.trim() && !attachment) || busy) return;
    setBusy(true);
    try {
      await onSend(text, attachment);
      setText('');
    } catch (e) {
      toast.error('Message not sent');
    } finally {
      setBusy(false);
      ref.current?.focus();
    }
  };

  const pickFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const up = await uploadFile(file);
      setBusy(false);
      await submit({ url: up.url, type: up.type, name: up.name });
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Upload failed');
      setBusy(false);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="relative">
      {emoji && (
        <div ref={pickerRef} className="absolute bottom-full mb-2 left-0 z-50">
          <Picker
            data={data}
            theme={theme}
            previewPosition="none"
            skinTonePosition="none"
            onEmojiSelect={(em) => { setText((t) => t + em.native); ref.current?.focus(); }}
          />
        </div>
      )}
      <div className={`flex items-end gap-1 rounded-[24px] border border-zinc-200 bg-white focus-within:border-[#7380b6]/60 transition-colors ${compact ? 'p-1' : 'p-1.5'}`}>
        <button type="button" onClick={() => setEmoji((v) => !v)} className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100" aria-label="Emoji">
          <Smile className="w-[18px] h-[18px]" />
        </button>
        {!compact && (
          <button type="button" onClick={() => fileRef.current?.click()} className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100" aria-label="Attach a file">
            <Paperclip className="w-[18px] h-[18px]" />
          </button>
        )}
        <input ref={fileRef} type="file" className="hidden" onChange={pickFile} />
        <textarea
          ref={ref}
          rows={1}
          value={text}
          autoFocus={autoFocus}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
          }}
          placeholder={placeholder}
          className="flex-1 resize-none bg-transparent border-0 text-sm text-zinc-900 placeholder:text-zinc-400 py-2 px-1 max-h-[140px] focus:outline-none focus:ring-0"
          style={{ outline: 'none', boxShadow: 'none' }}
          data-testid="chat-input"
        />
        <button
          type="button"
          onClick={() => submit()}
          disabled={busy || !text.trim()}
          className="w-9 h-9 rounded-full flex items-center justify-center bg-[#7380b6] text-white disabled:opacity-40 hover:bg-[#5f6ca3]"
          aria-label="Send"
          data-testid="chat-send"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}
