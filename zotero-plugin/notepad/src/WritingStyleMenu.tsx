// SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The writing-style menu in a document header. It mirrors Nodus Scriptor's
 * "Pulir" panel: three fixed styles, the user's favorite models (plus the
 * current one) and a proposal that is reviewed before it replaces the text.
 * No custom styles: the menu is deliberately small and predictable.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { aiModel, aiModelOptions, aiModelOptionsSync, runAi, WRITING_STYLE_IDS, type AiModelOption, type WritingStyleId } from './ai';
import type { EditorHandle } from './Editor';
import { service } from './host';
import { Icon } from './shim/ui';
import { tr, type StringKey } from './strings';
import { IconButton, useToast } from './ui';

type ModelRef = { provider: string; model: string };
type Proposal = { range: { from: number; to: number }; original: string; text: string; done: boolean };
const STYLE_ICONS: Record<WritingStyleId, string> = { formal: 'pencil', academic: 'book', simplify: 'bulb', complete: 'plus' };
const modelKey = (model: ModelRef | null | undefined) => model ? `${model.provider}::${model.model}` : '';
const parseModel = (value: unknown): ModelRef | null => {
  const text = String(value || '');
  const at = text.indexOf('::');
  return at > 0 ? { provider: text.slice(0, at), model: text.slice(at + 2) } : null;
};
const isStyle = (value: unknown): value is WritingStyleId => WRITING_STYLE_IDS.includes(value as WritingStyleId);

export function WritingStyleMenu({ editor, disabled, compact }: { editor: RefObject<EditorHandle | null>; disabled?: boolean; compact?: boolean }) {
  const initial = service().getSettings();
  const [open, setOpen] = useState(false);
  const [modelList, setModelList] = useState(false);
  const [styleId, setStyleId] = useState<WritingStyleId>(() => isStyle(initial.writingStyleId) ? initial.writingStyleId : 'academic');
  const [model, setModel] = useState<ModelRef | null>(() => parseModel(initial.aiModel) || aiModel()?.model || null);
  const [models, setModels] = useState<AiModelOption[]>(() => aiModelOptionsSync());
  const [modelsLoading, setModelsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [error, setError] = useState('');
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const toast = useToast();

  const close = useCallback(() => {
    abort.current?.abort(); abort.current = null;
    editor.current?.setReview(null);
    setBusy(false); setProposal(null); setError(''); setModelList(false); setOpen(false);
  }, [editor]);

  useEffect(() => () => { abort.current?.abort(); }, []);
  useEffect(() => { if (disabled && open) close(); }, [disabled, open, close]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setModelsLoading(true);
    void aiModelOptions().then(list => {
      if (!alive) return;
      setModels(list);
      setModel(current => current && list.some(option => modelKey(option) === modelKey(current)) ? current : (list.find(option => option.favorite) || list[0]) || null);
    }).catch(() => undefined).finally(() => { if (alive) setModelsLoading(false); });
    return () => { alive = false; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && (panel.current?.contains(target) || trigger.current?.contains(target))) return;
      close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); close();
    };
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', close);
    };
  }, [open, close]);

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const button = trigger.current, popup = panel.current;
      if (!button || !popup) return;
      const anchor = button.getBoundingClientRect();
      const width = Math.min(popup.offsetWidth || 340, window.innerWidth - 16);
      const left = Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8));
      const top = anchor.bottom + 6;
      const maxHeight = Math.max(220, window.innerHeight - top - 8);
      setPos(current => current && current.left === left && current.top === top && current.width === width && current.maxHeight === maxHeight
        ? current : { left, top, width, maxHeight });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  const selection = open ? editor.current?.selection() ?? null : null;
  const selectedText = selection?.text.trim() || '';
  const blocked = !!selection?.protectedContent;
  const canRun = Boolean(selectedText) && !blocked && Boolean(model) && !disabled;

  const chooseStyle = (id: WritingStyleId) => {
    if (busy) return;
    setStyleId(id);
    service().setSettings({ writingStyleId: id });
  };
  const chooseModel = (option: AiModelOption) => {
    if (busy) return;
    const next = { provider: option.provider, model: option.model };
    setModel(next);
    service().setSettings({ aiModel: modelKey(next) });
    setModelList(false);
  };

  const cancel = () => {
    abort.current?.abort(); abort.current = null;
    editor.current?.setReview(null);
    setBusy(false); setProposal(null); setError('');
  };

  const start = async () => {
    const current = editor.current?.selection();
    if (!current || !current.text.trim()) { setError(tr('ai.selectFirst')); return; }
    if (current.protectedContent) { setError(tr('ai.protected')); return; }
    if (!model) { setError(tr('styleAi.noFavorites')); return; }
    abort.current?.abort();
    const controller = new AbortController(); abort.current = controller;
    const range = { from: current.from, to: current.to };
    const original = current.text;
    setError(''); setBusy(true); setProposal({ range, original, text: '', done: false });
    try {
      const result = await runAi('style', original, {
        model, styleId, signal: controller.signal,
        onDelta: text => {
          if (controller.signal.aborted) return;
          setProposal({ range, original, text, done: false });
          editor.current?.setReview({ range, original, proposed: text, complete: false });
        },
      });
      if (controller.signal.aborted) return;
      setProposal({ range, original, text: result, done: true });
      editor.current?.setReview({ range, original, proposed: result, complete: true });
    } catch (cause) {
      if (!controller.signal.aborted) {
        const message = String((cause as Error)?.message ?? cause);
        setError(message === 'no-model' ? tr('ai.noModel') : tr('ai.failed', { error: message }));
        setProposal(null);
        editor.current?.setReview(null);
      }
    } finally {
      if (abort.current === controller) { abort.current = null; setBusy(false); }
    }
  };

  const reject = () => {
    editor.current?.setReview(null);
    setProposal(null); setError('');
  };

  const accept = () => {
    if (!proposal?.done || !proposal.text.trim()) return;
    try {
      editor.current?.setReview(null);
      editor.current?.replaceRange(proposal.range, proposal.text);
      toast(tr('ai.applied'));
      setProposal(null); setError(''); setOpen(false);
    } catch (cause) {
      setError(String((cause as Error)?.message ?? cause));
    }
  };

  const triggerLabel = `${tr('styleAi.title')} · ${tr(`styleAi.${styleId}` as StringKey)}`;
  return <>
    <button ref={trigger} type="button" className={`zs-style-trigger${compact ? ' zs-style-trigger--compact' : ''}${open ? ' zs-on' : ''}`} disabled={disabled} aria-label={triggerLabel} title={triggerLabel} aria-haspopup="dialog" aria-expanded={open} onMouseDown={event => event.preventDefault()} onClick={() => { if (open) close(); else { setError(''); setModelList(false); setProposal(null); setOpen(true); } }}>
      <Icon name="sparkles" size={15} /><span className="zs-style-trigger-label">{tr('styleAi.title')}</span><Icon name="chevron" size={11} />
    </button>
    {open && createPortal(<div ref={panel} className="zs-style-panel" role="dialog" aria-label={tr('styleAi.title')} style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, width: pos?.width, maxHeight: pos?.maxHeight, visibility: pos ? 'visible' : 'hidden' }} onMouseDown={event => { if ((event.target as Element).closest('button')) event.preventDefault(); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}>
      <header className="zs-style-head">
        <span className="zs-style-head-ico"><Icon name="sparkles" size={17} /></span>
        <div className="zs-style-head-copy"><b>{tr('styleAi.title')}</b><small>{tr('styleAi.subtitle')}</small></div>
        <IconButton icon="x" label={tr('act.close')} size={14} onClick={close} />
      </header>
      {!proposal && <>
        <div className="zs-style-field">
          <span className="zs-style-label">{tr('styleAi.style')}</span>
          <div className="zs-style-choices" role="radiogroup" aria-label={tr('styleAi.style')}>
            {WRITING_STYLE_IDS.map(id => <button key={id} type="button" role="radio" aria-checked={styleId === id} className={`zs-style-choice${styleId === id ? ' zs-on' : ''}`} disabled={busy} onClick={() => chooseStyle(id)}>
              <span className="zs-style-choice-ico"><Icon name={STYLE_ICONS[id]} size={15} /></span>
              <span className="zs-style-choice-copy"><b>{tr(`styleAi.${id}` as StringKey)}</b><small>{tr(`styleAi.${id}Desc` as StringKey)}</small></span>
            </button>)}
          </div>
        </div>
        <div className="zs-style-field">
          <span className="zs-style-label">{tr('styleAi.model')}</span>
          <button type="button" className="zs-style-model" disabled={busy} aria-haspopup="listbox" aria-expanded={modelList} onClick={() => setModelList(value => !value)}>
            <span className="zs-style-model-name">{model ? model.model : tr('styleAi.noFavorites')}</span>
            {model && <span className="zs-style-model-provider">{model.provider}</span>}
            <Icon name="chevron" size={12} />
          </button>
          {modelList && <div className="zs-style-model-list" role="listbox" aria-label={tr('styleAi.model')}>
            {models.map(option => {
              const selected = modelKey(option) === modelKey(model);
              return <button key={modelKey(option)} type="button" role="option" aria-selected={selected} className={`zs-style-model-row${selected ? ' zs-on' : ''}`} onClick={() => chooseModel(option)}>
                <span className={`zs-style-model-mark${option.favorite ? ' zs-style-model-mark--fav' : ''}`} title={option.favorite ? tr('styleAi.favorite') : undefined}>{option.favorite ? <Icon name="star" size={12} /> : <span className="zs-style-model-dot" aria-hidden="true" />}</span>
                <span className="zs-style-model-copy"><b>{option.model}</b><small>{option.provider}{selected ? ' · ' + tr('styleAi.currentModel') : ''}</small></span>
                {selected && <Icon name="check" size={13} />}
              </button>;
            })}
            {!models.length && <p className="zs-style-empty">{modelsLoading ? tr('styleAi.loadingModels') : tr('styleAi.noFavorites')}</p>}
          </div>}
        </div>
        <p className={`zs-style-selection${selectedText ? '' : ' zs-style-selection--empty'}`}>{blocked ? tr('ai.protected') : selectedText ? `“${selectedText.length > 150 ? selectedText.slice(0, 150) + '…' : selectedText}”` : tr('styleAi.emptySelection')}</p>
        {error && <p className="zs-error" role="alert">{error}</p>}
        <div className="zs-style-actions"><button type="button" className="zs-btn zs-btn--primary zs-style-run" disabled={!canRun || busy} onClick={() => void start()}><Icon name="sparkles" size={14} />{busy ? tr('ai.working') : tr('styleAi.improve')}</button></div>
      </>}
      {proposal && <div className="zs-style-review">
        <p className="zs-style-label">{busy ? tr('ai.working') : proposal.done ? tr('ai.review') : tr('ai.working')}</p>
        <div className="zs-ai-text">{proposal.text || '…'}</div>
        {error && <p className="zs-error" role="alert">{error}</p>}
        <div className="zs-style-review-actions">
          {busy ? <button type="button" className="zs-btn" onClick={cancel}>{tr('act.cancel')}</button> : <>
            <button type="button" className="zs-btn" onClick={reject}>{tr('act.reject')}</button>
            <button type="button" className="zs-btn" onClick={() => void start()}>{tr('styleAi.regenerate')}</button>
            <button type="button" className="zs-btn zs-btn--primary" disabled={!proposal.done || !proposal.text.trim()} onClick={accept}>{tr('act.accept')}</button>
          </>}
        </div>
      </div>}
    </div>, document.body)}
  </>;
}
