// One review session, loaded and kept live, for whatever shows it: the review shell, or an open row on Home
// (R4, R5, spec 011). Calls `POST /open` once, owns the one live-update stream and shares it through the review
// context, so nothing inside opens a stream of its own.

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Question, SessionDetail } from '../../contracts/http.ts';
import { ApiError, getSession, listQuestions, openSession, subscribeSession, type SessionStream, type SessionStreamOptions } from '../api.ts';
import { createLiveStream, type LiveState, type LiveStream } from './live-stream.ts';
import { ReviewContext, type ReviewContextValue } from './review-context.ts';

type Handlers = Parameters<ReviewContextValue['subscribe']>[0];

export type LiveSession = {
  detail: SessionDetail | null;
  setDetail(detail: SessionDetail): void;
  /** The session no longer exists. */
  gone: boolean;
  error: string | null;
  /** Records why a request about this session failed. */
  fail(error: unknown): void;
  questions: Question[];
  live: LiveState;
  reconnect(): void;
  /** For `ReviewContext.Provider`. */
  value: ReviewContextValue;
};

export function useLiveSession(sessionId: string): LiveSession {
  const outer = useContext(ReviewContext);
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [live, setLive] = useState<LiveState>('connecting');
  const listeners = useRef(new Set<Handlers>());
  const stream = useRef<SessionStream | null>(null);
  const model = useRef<LiveStream | null>(null);

  const fail = (e: unknown): void => {
    if (e instanceof ApiError && e.status === 404) setGone(true);
    else setError(e instanceof Error ? e.message : 'The request failed.');
  };
  const reloadDetail = useCallback(() => getSession(sessionId).then((d) => (setDetail(d), setError(null))).catch(fail), [sessionId]);
  const reloadQuestions = useCallback(() => listQuestions(sessionId).then(setQuestions).catch(() => undefined), [sessionId]);

  const open = useCallback((): void => {
    stream.current?.close();
    const each = (key: keyof Handlers) => (data: unknown): void => {
      for (const l of listeners.current) (l[key] as ((d: unknown) => void) | undefined)?.(data);
    };
    const options: SessionStreamOptions = {
      session: (d) => (each('session')(d), void reloadDetail()),
      snapshot: (d) => (each('snapshot')(d), void reloadDetail()),
      question: (d) => (each('question')(d), void reloadQuestions()),
      'answer-delta': each('answer-delta'),
      summary: each('summary'),
      'summary-delta': each('summary-delta'),
      risk: each('risk'),
      // The Context rows for specification and TDD evidence come from the session detail, so refresh it too.
      'spec-context': (d) => (each('spec-context')(d), void reloadDetail()),
      onQuestions: (q) => {
        setQuestions(q);
        for (const l of listeners.current) l.onQuestions?.(q);
      },
      onSummaries: (id, s) => {
        for (const l of listeners.current) l.onSummaries?.(id, s);
      },
      onOpen: () => {
        model.current?.opened();
        void reloadDetail(); // an event sent between the first GET and this subscription is not replayed
      },
      onError: (rs) => {
        model.current?.errored(rs);
        void getSession(sessionId).catch(fail); // a deleted session answers 404
      },
    };
    stream.current = subscribeSession(sessionId, options);
  }, [sessionId, reloadDetail, reloadQuestions]);

  useEffect(() => {
    model.current = createLiveStream(setLive);
    openSession(sessionId)
      .then((d) => (setDetail(d), void reloadQuestions()))
      .catch(fail);
    open();
    return () => {
      stream.current?.close();
      model.current?.dispose();
    };
  }, [sessionId]);

  const reconnect = (): void => {
    model.current?.reconnect();
    open();
    void reloadDetail();
    void reloadQuestions().then(() => undefined);
  };

  const value = useMemo<ReviewContextValue>(
    () => ({
      ...(detail === null ? {} : { session: detail }),
      subscribe(handlers) {
        listeners.current.add(handlers);
        return () => void listeners.current.delete(handlers);
      },
      announce: outer.announce,
      announceBackground: outer.announceBackground,
      openAsk: outer.openAsk,
    }),
    [detail, outer.announce, outer.announceBackground, outer.openAsk],
  );

  return { detail, setDetail, gone, error, fail, questions, live, reconnect, value };
}
