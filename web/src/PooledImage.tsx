import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
  type ImgHTMLAttributes,
} from 'react'
import { canPrefetch, type Lease, type MediaPool, type Priority, type Rendition } from './mediaPool'

export const MediaContext = createContext<{ pool: MediaPool; visible: boolean; online: boolean } | null>(null)
export const mediaBudget = (small: boolean) => (small ? 24 : 64) * 1024 * 1024

type Frame = { version: string; href: string; fresh: boolean }
type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'id'> & {
  ref?: Ref<HTMLImageElement>
  id: string
  version: string
  variant: Rendition
  priority: Priority
  onFailure?: () => void
}

export function PooledImage({ id, version, variant, priority, onFailure, className, ...props }: Props) {
  // Only release the lease. Rewriting src on a detached card can retain
  // its entire grid. The pool owns URL revocation, including on logout.
  const session = useContext(MediaContext)
  const pool = session?.pool
  const shown = useRef<Lease | undefined>(undefined)
  const latest = useRef({ onFailure })
  latest.current = { onFailure }
  const [frame, setFrame] = useState<Frame>()
  const [desired, choose] = useState({ version, variant })
  // A different asset is never allowed to inherit the old bitmap. In the
  // same asset retain the existing lease while a larger size decodes.
  useLayoutEffect(() => {
    if (version !== desired.version || !shown.current) {
      if (version !== desired.version || variant !== desired.variant) choose({ version, variant })
    } else if (variant !== desired.variant && (variant === 'preview' || desired.variant === 'preview')) {
      // A failed full preview can be retried while its fallback stays visible.
      choose({ version, variant })
    } else if (variant === 'medium' && desired.variant === 'thumb') {
      const timer = setTimeout(() => choose({ version, variant }), 120)
      return () => clearTimeout(timer)
    }
  }, [version, variant, desired])
  const size = desired.version === version ? desired.variant : variant
  useLayoutEffect(() => {
    return () => {
      shown.current?.release()
      shown.current = undefined
    }
  }, [pool, version])
  useLayoutEffect(() => {
    if (!pool || !id || !session?.online || !session.visible || (priority > 1 && !canPrefetch())) return
    let current = true
    const lease = pool.acquire({ id, version, variant: size }, priority)
    function display(href: string, fresh: boolean) {
      if (!current) return
      const old = shown.current
      shown.current = lease
      setFrame((prev) => (prev?.href === href && prev.version === version ? prev : { href, version, fresh }))
      old?.release()
    }
    if (lease.hit) display(lease.hit.href, false)
    else
      lease.ready
        .then((image) => display(image.href, !shown.current))
        .catch((error) => {
          if (current && (!shown.current || size === 'preview') && error?.name !== 'AbortError')
            latest.current.onFailure?.()
        })
    return () => {
      current = false
      if (shown.current !== lease) lease.release()
    }
  }, [pool, id, version, size, priority, session?.visible, session?.online])
  const image = frame?.version === version ? frame : undefined
  return (
    <img
      {...props}
      alt={props.alt ?? ''}
      draggable={false}
      className={className}
      data-fresh={image?.fresh || undefined}
      src={image?.href}
    />
  )
}
