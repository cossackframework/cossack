/** Adds a class to elements when they scroll into view, also to elements added later.
Returns a cleanup function. */
export interface ScrollRevealOptions {
  selector?: string;
  revealedClass?: string;
  threshold?: number;
  rootMargin?: string;
  /** Default true. With `false` the class goes away when the element leaves. */
  once?: boolean;
  root?: Element | null;
}

export function setupScrollReveal(options: ScrollRevealOptions = {}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const {
    selector = '.scroll-reveal',
    revealedClass = 'revealed',
    threshold = 0.1,
    rootMargin = '0px 0px -50px 0px',
    once = true,
    root = null,
  } = options;

  const observed = new WeakSet<Element>();

  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add(revealedClass);
          if (once) io.unobserve(entry.target);
        } else if (!once) {
          entry.target.classList.remove(revealedClass);
        }
      }
    },
    { threshold, rootMargin, root },
  );

  const observe = (el: Element) => {
    if (observed.has(el)) return;
    observed.add(el);
    io.observe(el);
  };

  const scan = () => {
    document.querySelectorAll(`${selector}:not(.${revealedClass})`).forEach(observe);
  };

  scan();

  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of Array.from(m.addedNodes)) {
        if (node.nodeType !== 1) continue;
        const el = node as Element;
        if (typeof el.matches === 'function' && el.matches(selector)) observe(el);
        if (typeof el.querySelectorAll === 'function') {
          el.querySelectorAll(selector).forEach(observe);
        }
      }
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });

  const onReady = () => scan();
  document.addEventListener('cossack:ready', onReady);

  return () => {
    io.disconnect();
    mo.disconnect();
    document.removeEventListener('cossack:ready', onReady);
  };
}
