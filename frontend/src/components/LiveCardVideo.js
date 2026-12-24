import { useEffect, useRef, useState } from 'react';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

/** The running broadcast on the card of a video endpoint, without sound.
 *  Every player takes the full bitrate from the server, so it only loads while the card is on screen. */
export default function LiveCardVideo({ id, name }) {
  const box = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={box} className="absolute inset-0" data-testid={`video-live-picture-${id}`}>
      {visible && (
        <iframe
          src={`${API}/videos/watch/${id}?card=1`}
          title={`${name} live`}
          allow="autoplay"
          tabIndex={-1}
          className="w-full h-full border-0 pointer-events-none"
        />
      )}
    </div>
  );
}
