/* eslint-disable */
import { useEffect, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useAuth } from '../../context/AuthContext';
import { getTheme } from '../../lib/theme';

export const INTRO_FLAG = 'clara-intro';

const ease = [0.2, 0.8, 0.2, 1];

/*
 * Short logo animation that plays once right after signing in:
 * the chevron draws itself, the divider grows and the wordmark slides out.
 */
export default function ClaraIntro() {
  const { user } = useAuth();
  const reduce = useReducedMotion();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!user) return;
    let pending = false;
    try { pending = sessionStorage.getItem(INTRO_FLAG) === '1'; } catch (e) {}
    if (!pending) return;
    try { sessionStorage.removeItem(INTRO_FLAG); } catch (e) {}
    setVisible(true);
    const t = setTimeout(() => setVisible(false), reduce ? 900 : 3000);
    return () => clearTimeout(t);
  }, [user, reduce]);

  const dark = getTheme() === 'dark';
  const name = user?.name?.split(' ')[0];

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="clara-intro"
          className="fixed inset-0 z-[400] flex items-center justify-center clara-canvas-bg cursor-pointer"
          onClick={() => setVisible(false)}
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.5, ease } }}
          data-testid="clara-intro"
        >
          <motion.div
            className="flex flex-col items-center gap-6"
            exit={{ scale: 1.06, transition: { duration: 0.5, ease } }}
          >
            <div className="relative flex items-center gap-5">
              <motion.span
                aria-hidden="true"
                className="absolute left-[-29px] top-[-22px] h-24 w-24 rounded-full"
                style={{ background: 'radial-gradient(circle, rgba(115,128,182,0.45), rgba(115,128,182,0) 70%)' }}
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: [0, 1, 0.55], scale: [0.6, 1.15, 1] }}
                transition={{ duration: 1.2, delay: 0.25, ease }}
              />
              <svg width="38" height="52" viewBox="0 0 350 481" fill="none" className="relative" aria-hidden="true">
                <motion.path
                  d="M300 40L60 240.5L300 441"
                  stroke="#7380b6"
                  strokeWidth="58"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: reduce ? 1 : 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.75, ease }}
                />
              </svg>
              <motion.span
                className="h-12 w-px origin-center"
                style={{ backgroundColor: dark ? '#3a4252' : '#cbd5e1' }}
                initial={{ scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ duration: 0.45, delay: reduce ? 0 : 0.55, ease }}
              />
              <span className="overflow-hidden">
                <motion.span
                  className="block font-display text-[56px] font-bold leading-none tracking-tight"
                  style={{ color: dark ? '#e8ecf4' : '#0f172a' }}
                  initial={{ x: reduce ? 0 : '-105%', opacity: reduce ? 1 : 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  transition={{ duration: 0.6, delay: reduce ? 0 : 0.75, ease }}
                >
                  Clara
                </motion.span>
              </span>
            </div>
            <span className="flex flex-col items-center gap-2 mt-2">
              <span className="flex flex-wrap justify-center gap-x-[0.28em] text-[26px] sm:text-[30px] font-semibold tracking-[-0.02em]" style={{ color: dark ? '#e8ecf4' : '#0f172a' }} data-testid="clara-intro-welcome">
                {['Welcome', 'to', 'Clara'].map((w, i) => (
                  <motion.span
                    key={w}
                    initial={{ opacity: 0, y: 14, filter: 'blur(6px)' }}
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    transition={{ duration: 0.55, delay: reduce ? 0 : 1.2 + i * 0.14, ease }}
                    className={w === 'Clara' ? 'text-[#7380b6]' : ''}
                  >
                    {w}
                  </motion.span>
                ))}
              </span>
              {name && (
                <motion.span
                  className="text-[15px] font-medium"
                  style={{ color: dark ? '#8b95a7' : '#64748b' }}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: reduce ? 0 : 1.75, ease }}
                >
                  Good to see you, {name}
                </motion.span>
              )}
            </span>
            {!reduce && (
              <motion.span
                aria-hidden="true"
                className="mt-6 h-[3px] w-40 rounded-full overflow-hidden"
                style={{ backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' }}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.9, duration: 0.4 }}
              >
                <motion.span
                  className="block h-full rounded-full bg-[#7380b6]"
                  initial={{ width: '0%' }}
                  animate={{ width: '100%' }}
                  transition={{ delay: 0.9, duration: 2, ease: 'easeInOut' }}
                />
              </motion.span>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
