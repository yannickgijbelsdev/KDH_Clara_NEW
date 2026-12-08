import { useEffect, useRef, useState } from 'react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { AnimatePresence, motion } from 'framer-motion';
import { Question } from '@phosphor-icons/react/dist/csr/Question';
import { WarningCircle } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { registerDialogHost } from '../../lib/dialogs';

export default function DialogHost() {
  const [stack, setStack] = useState([]);
  const [value, setValue] = useState('');
  const inputRef = useRef(null);
  const current = stack[0];

  useEffect(() => registerDialogHost((item) => setStack((s) => [...s, item])), []);
  useEffect(() => {
    if (current?.kind === 'prompt') {
      setValue(current.defaultValue || '');
      setTimeout(() => inputRef.current?.select(), 30);
    }
  }, [current]);

  const finish = (result) => {
    if (!current) return;
    current.resolve(result);
    setStack((s) => s.slice(1));
  };

  const matches = !current?.match || value.trim() === current.match;
  const submit = () => {
    if (current.kind === 'prompt') {
      if (!matches || (current.required !== false && !value.trim())) return;
      finish(value);
    } else finish(true);
  };

  const danger = current?.tone === 'danger';
  const Icon = danger ? WarningCircle : Question;

  return (
    <AlertDialog.Root open={!!current} onOpenChange={(o) => !o && finish(current?.kind === 'prompt' ? null : null)}>
      <AnimatePresence>
        {current && (
          <AlertDialog.Portal forceMount>
            <AlertDialog.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-[2000] bg-black/30 backdrop-blur-[2px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => finish(null)}
              />
            </AlertDialog.Overlay>
            <AlertDialog.Content
              asChild
              forceMount
              onEscapeKeyDown={() => finish(null)}
            >
              <motion.div
                key={current.title}
                className="fixed left-1/2 top-1/2 z-[2001] w-[calc(100vw-32px)] max-w-[420px] bg-white rounded-[28px] clara-soft p-6 focus:outline-none"
                initial={{ opacity: 0, scale: 0.96, x: '-50%', y: '-46%' }}
                animate={{ opacity: 1, scale: 1, x: '-50%', y: '-50%' }}
                exit={{ opacity: 0, scale: 0.97, x: '-50%', y: '-48%' }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                data-testid="clara-dialog"
              >
                <div className={`w-11 h-11 rounded-2xl flex items-center justify-center mb-4 ${danger ? 'bg-rose-50 text-rose-600' : 'bg-[#7380b6]/10 text-[#7380b6]'}`}>
                  <Icon size={22} />
                </div>
                <AlertDialog.Title className="text-base font-semibold text-zinc-900 whitespace-pre-line">
                  {current.title}
                </AlertDialog.Title>
                {current.description ? (
                  <AlertDialog.Description className="text-sm text-zinc-500 mt-1.5 whitespace-pre-line">
                    {current.description}
                  </AlertDialog.Description>
                ) : (
                  <AlertDialog.Description className="sr-only">{current.title}</AlertDialog.Description>
                )}

                {current.kind === 'prompt' && (
                  <input
                    ref={inputRef}
                    value={value}
                    readOnly={!!current.readOnly}
                    onChange={(e) => setValue(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
                    placeholder={current.placeholder || current.match || ''}
                    className="mt-4 w-full h-11 px-4 rounded-2xl border border-zinc-200 bg-white text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7380b6]/40"
                    data-testid="clara-dialog-input"
                  />
                )}

                <div className="flex justify-end gap-2 mt-6">
                  {current.cancelLabel !== false && (
                    <button
                      type="button"
                      onClick={() => finish(current.kind === 'prompt' ? null : false)}
                      className="h-10 px-4 rounded-full text-sm text-zinc-600 hover:bg-zinc-100"
                      data-testid="clara-dialog-cancel"
                    >
                      {current.cancelLabel || 'Cancel'}
                    </button>
                  )}
                  <button
                    type="button"
                    autoFocus={current.kind !== 'prompt'}
                    onClick={submit}
                    disabled={current.kind === 'prompt' && (!matches || (current.required !== false && !value.trim()))}
                    className={`h-10 px-5 rounded-full text-sm font-medium text-white disabled:opacity-40 ${danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#7380b6] hover:bg-[#5f6ca3]'}`}
                    data-testid="clara-dialog-confirm"
                  >
                    {current.confirmLabel}
                  </button>
                </div>
              </motion.div>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        )}
      </AnimatePresence>
    </AlertDialog.Root>
  );
}
