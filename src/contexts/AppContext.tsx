import { DEFAULT_COVER } from "@/lib/localArt";
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Conversation, HouseUser, Message, Post, Purchase, Ritual, Story, User } from "@/types";
import { clearAll, loadKey, saveKey } from "@/lib/storage";
import { seedConversations, seedPosts, seedRituals, seedStories, seedUsers } from "@/lib/mockData";
import { uid } from "@/lib/utils";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import {
  fetchRemoteUser,
  remoteLogin,
  remoteLogout,
  remoteRegister,
  remoteUpdateProfile,
  type AuthResult,
  type RegisterInput,
} from "@/lib/remoteAuth";
import {
  fetchRemoteHouses,
  fetchRemotePosts,
  fetchPostComments,
  isRemoteId,
  remoteAddComment,
  remoteCreatePost,
  remoteSetLike,
  remoteDeletePost,
  remoteEditPostText,
  fetchMyPostTextLocks,
  fetchMyPostDeleteStates,
  remoteSetCommentsOff,
  remoteSetCommentHidden,
} from "@/lib/remoteData";
import { exposeState } from "@/lib/dataSource";
import { registerAccess } from "@/lib/access";
import { mergeFeedComments, withLoadedComments, withNewComment } from "@/lib/postCommentsCore";
import { canReserveDemoRitual, canSendDemoMessage, mergeDemoMessage, normalizeDemoEmail } from "@/lib/demoState";
import {
  isAuthState,
  isConversationsState,
  isPostsState,
  isPurchasesState,
  isRitualsState,
  isStoriesState,
  isUsersState,
} from "@/lib/persistedState.js";

interface AppState {
  currentUser: User | null;
  users: User[];
  posts: Post[];
  stories: Story[];
  rituals: Ritual[];
  conversations: Conversation[];
  purchases: Purchase[];
  /** true quando o login é real (Supabase); false no modo demonstração local. */
  isRemoteAuth: boolean;
  /** false enquanto a sessão salva ainda está sendo verificada. */
  authReady: boolean;
  login: (email: string, password: string) => Promise<AuthResult>;
  logout: () => Promise<void>;
  register: (data: RegisterInput) => Promise<AuthResult>;
  createPost: (post: Omit<Post, "id" | "createdAt" | "likes" | "comments">, opts?: { cardPath?: string }) => Promise<Post | null>;
  /** Recarrega casas e publicações reais do servidor (sem efeito no modo demonstração). */
  refreshRemote: () => Promise<void>;
  /** Traz publicações que não estão entre as mais novas do feed (link antigo, salvos). */
  ensurePosts: (ids: string[]) => Promise<void>;
  addStory: (story: Omit<Story, "id" | "createdAt">) => Story;
  toggleLike: (postId: string) => void;
  /** Exclui a publicação (só a casa dona). Devolve null se saiu, ou a mensagem do motivo. */
  deletePost: (postId: string) => Promise<string | null>;
  commentPost: (postId: string, text: string) => void;
  /** Lê os comentários de uma publicação real (ao abrir a lista). Devolve true se carregou. */
  loadComments: (postId: string) => Promise<boolean>;
  /** Edita o texto da publicação (só a casa dona). Devolve null se salvou, ou a mensagem do motivo. */
  editPost: (postId: string, text: string) => Promise<string | null>;
  /** Liga/desliga os comentários novos da publicação (só a casa dona). */
  setCommentsOff: (postId: string, off: boolean) => Promise<string | null>;
  /** Oculta/mostra um comentário na publicação da casa (não apaga). */
  setCommentHidden: (postId: string, commentId: string, hidden: boolean) => Promise<string | null>;
  buyRitual: (ritualId: string) => Purchase | null;
  applyBoost: (level: "cidade" | "estado" | "pais", days: number) => void;
  applyHighlight: (scope: "local" | "cidade" | "estado" | "pais", days: number) => void;
  sendMessage: (toUserId: string, text: string) => boolean;
  getConversationWith: (otherId: string) => Conversation | null;
  getHouse: (id: string) => HouseUser | null;
  getUser: (id: string) => User | null;
  /** Salva alterações do perfil. Devolve false se o servidor recusar (modo real). */
  updateUser: (patch: Partial<User>) => Promise<boolean>;
}

/** Junta pessoas por id, mantendo as que já estavam (quem comentou e já foi lido continua disponível depois de recarregar o feed). */
function mergeById<T extends { id: string }>(prev: T[], add: T[]): T[] {
  if (add.length === 0) return prev;
  const have = new Set(prev.map((x) => x.id));
  return [...prev, ...add.filter((x) => !have.has(x.id))];
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  // Com banco real configurado, nenhum dado de demonstração é carregado (nem o que ficou no navegador de versões antigas).
  const [users, setUsers] = useState<User[]>(() => (isSupabaseConfigured ? [] : loadKey("users", seedUsers, isUsersState)));
  const [rituals, setRituals] = useState<Ritual[]>(() => (isSupabaseConfigured ? [] : loadKey("rituals", seedRituals, (value): value is Ritual[] => isRitualsState(value, users))));
  const [posts, setPosts] = useState<Post[]>(() => (isSupabaseConfigured ? [] : loadKey("posts", seedPosts, (value): value is Post[] => isPostsState(value, users, rituals))));
  const [stories, setStories] = useState<Story[]>(() => (isSupabaseConfigured ? [] : loadKey("stories", seedStories, (value): value is Story[] => isStoriesState(value, users))));
  const [conversations, setConversations] = useState<Conversation[]>(() => (isSupabaseConfigured ? [] : loadKey("conversations", seedConversations, (value): value is Conversation[] => isConversationsState(value, users))));
  const [purchases, setPurchases] = useState<Purchase[]>(() => (isSupabaseConfigured ? [] : loadKey("purchases", [], (value): value is Purchase[] => isPurchasesState(value, users, rituals))));
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => (isSupabaseConfigured ? null : loadKey("auth", null, (value): value is string | null => isAuthState(value, users))));

  const [remoteUser, setRemoteUser] = useState<User | null>(null);
  const [remoteHouses, setRemoteHouses] = useState<HouseUser[]>([]);
  const [remotePosts, setRemotePosts] = useState<Post[]>([]);
  const [remoteCommenters, setRemoteCommenters] = useState<User[]>([]);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const load = async (userId: string | null, email: string) => {
      const u = userId ? await fetchRemoteUser(userId, email) : null;
      if (active) setRemoteUser(u);
    };
    supabase.auth
      .getSession()
      .then(({ data }) => load(data.session?.user.id ?? null, data.session?.user.email ?? ""))
      .catch(() => active && setRemoteUser(null))
      .finally(() => active && setAuthReady(true));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      // Fora do callback para evitar deadlock do cliente Supabase.
      setTimeout(() => void load(session?.user.id ?? null, session?.user.email ?? ""), 0);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const extraPosts = useRef(new Set<string>());
  const refreshRemote = async () => {
    if (!isSupabaseConfigured) return;
    const [houses, recent, locks, dels, extra] = await Promise.all([fetchRemoteHouses(), fetchRemotePosts(), fetchMyPostTextLocks(), fetchMyPostDeleteStates(), fetchRemotePosts([...extraPosts.current])]);
    const known = new Set(recent.posts.map((p) => p.id));
    const feed = { ...recent, posts: [...recent.posts, ...extra.posts.filter((p) => !known.has(p.id))] };
    setRemoteHouses(houses);
    const fresh = feed.posts.map((p) => (locks.has(p.id) || dels.has(p.id) ? { ...p, ...(locks.has(p.id) ? { textLock: locks.get(p.id) } : {}), ...(dels.has(p.id) ? { deleteInfo: dels.get(p.id) } : {}) } : p));
    setRemotePosts((prev) => mergeFeedComments(prev, fresh));
    setRemoteCommenters((prev) => mergeById(prev, feed.commenters));
  };

  const ensurePosts = async (ids: string[]) => {
    const missing = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id) && !remotePosts.some((p) => p.id === id)).slice(0, 100);
    if (!isSupabaseConfigured || missing.length === 0) return;
    missing.forEach((id) => extraPosts.current.add(id));
    const got = (await fetchRemotePosts(missing)).posts;
    setRemotePosts((prev) => [...prev, ...got.filter((p) => !prev.some((x) => x.id === p.id))]);
  };

  const remoteUserId = remoteUser?.id ?? null;
  useEffect(() => {
    if (remoteUserId) {
      void refreshRemote();
      void registerAccess();
    } else {
      setRemoteHouses([]);
      setRemotePosts([]);
      extraPosts.current.clear();
      setRemoteCommenters([]);
    }
     
  }, [remoteUserId]);

  const persist = (key: string, value: unknown) => {
    if (!saveKey(key, value)) {
      console.warn(`Ilê Conecta: não foi possível persistir "${key}" neste navegador.`);
    }
  };

  useEffect(() => {
    if (isSupabaseConfigured) return;
    persist("users", users);
  }, [users]);
  useEffect(() => {
    if (isSupabaseConfigured) return;
    persist("posts", posts);
  }, [posts]);
  useEffect(() => {
    if (isSupabaseConfigured) return;
    persist("stories", stories);
  }, [stories]);
  useEffect(() => {
    if (isSupabaseConfigured) return;
    persist("rituals", rituals);
  }, [rituals]);
  useEffect(() => {
    if (isSupabaseConfigured) return;
    persist("conversations", conversations);
  }, [conversations]);
  useEffect(() => {
    if (isSupabaseConfigured) return;
    persist("purchases", purchases);
  }, [purchases]);
  useEffect(() => {
    if (isSupabaseConfigured) return;
    persist("auth", currentUserId);
  }, [currentUserId]);
  // Limpa do navegador o que versões antigas guardaram da demonstração (contas de exemplo, conversas, compras).
  useEffect(() => {
    if (isSupabaseConfigured) clearAll();
  }, []);

  // Com Supabase configurado, só existe usuário logado de verdade; contas demo nunca ficam ativas.
  const currentUser = useMemo(
    () => (isSupabaseConfigured ? remoteUser : users.find((u) => u.id === currentUserId) || null),
    [users, currentUserId, remoteUser]
  );
  const exposed = useMemo(
    () => exposeState({
      remote: isSupabaseConfigured,
      demo: { users, posts, stories, rituals, conversations, purchases },
      real: { users: [...remoteHouses, ...remoteCommenters, ...(remoteUser ? [remoteUser] : [])], posts: remotePosts },
    }),
    [users, posts, stories, rituals, conversations, purchases, remoteUser, remoteHouses, remoteCommenters, remotePosts]
  );
  const allUsers = exposed.users;
  const allPosts = exposed.posts;

  const value: AppState = {
    currentUser,
    users: allUsers,
    isRemoteAuth: isSupabaseConfigured,
    authReady,
    refreshRemote,
    ensurePosts,
    posts: allPosts,
    stories: exposed.stories,
    rituals: exposed.rituals,
    conversations: exposed.conversations,
    purchases: exposed.purchases,
    async login(email, password) {
      if (isSupabaseConfigured) {
        const result = await remoteLogin(email, password);
        if (result.ok && result.user) setRemoteUser(result.user);
        return result;
      }
      const normalizedEmail = normalizeDemoEmail(email);
      const u = users.find((x) => x.email.trim().toLowerCase() === normalizedEmail && x.password === password);
      if (!u) return { ok: false, error: "E-mail ou senha inválidos" };
      setCurrentUserId(u.id);
      return { ok: true, user: u };
    },
    async logout() {
      if (isSupabaseConfigured) {
        await remoteLogout();
        setRemoteUser(null);
        return;
      }
      setCurrentUserId(null);
    },
    async register(data) {
      if (isSupabaseConfigured) {
        const result = await remoteRegister(data);
        if (result.ok && result.user) setRemoteUser(result.user);
        return result;
      }
      const normalizedEmail = normalizeDemoEmail(data.email);
      if (!normalizedEmail || users.some((existing) => existing.email.trim().toLowerCase() === normalizedEmail)) {
        return { ok: false, error: "Já existe uma conta de demonstração com esse e-mail." };
      }
      const base = {
        id: uid(data.type === "commercial" ? "casa" : "user"),
        email: normalizedEmail,
        password: data.password,
        name: data.name.trim(),
        city: data.city,
        state: data.state,
        country: data.country,
        createdAt: new Date().toISOString(),
        avatar: "",
      };
      const user: User =
        data.type === "commercial"
          ? {
              ...base,
              type: "commercial",
              cover: DEFAULT_COVER,
              category: data.category || "Casa Espiritual",
              tags: [],
              rating: 5,
              followers: 0,
            }
          : { ...base, type: "personal" };
      setUsers((prev) => [...prev, user]);
      setCurrentUserId(user.id);
      return { ok: true, user };
    },
    async createPost(post, opts) {
      if (isSupabaseConfigured) {
        if (!currentUser) return null;
        const saved = await remoteCreatePost(currentUser.id, {
          content: post.content,
          kind: post.kind,
          category: post.category,
          eventId: post.eventId,
          image: post.image,
          card: post.card && opts?.cardPath ? { style: post.card.style, path: opts.cardPath, scrimPct: post.card.scrimPct, letters: post.card.letters } : undefined,
        });
        if (saved) setRemotePosts((prev) => [saved, ...prev]);
        return saved;
      }
      const p: Post = { ...post, id: uid("post"), createdAt: new Date().toISOString(), likes: [], comments: [] };
      setPosts((prev) => [p, ...prev]);
      return p;
    },
    addStory(story) {
      const s: Story = { ...story, id: uid("s"), createdAt: new Date().toISOString() };
      setStories((prev) => [s, ...prev]);
      return s;
    },
    async deletePost(postId) {
      const generic = "Não foi possível excluir agora. Tente novamente.";
      if (!currentUser) return generic;
      if (isRemoteId(postId)) {
        const current = remotePosts.find((p) => p.id === postId);
        if (!current || current.houseId !== currentUser.id) return generic;
        const err = await remoteDeletePost(postId, current.card?.path);
        if (err === null) setRemotePosts((prev) => prev.filter((p) => p.id !== postId));
        return err;
      }
      const mine = posts.find((p) => p.id === postId);
      if (!mine || mine.houseId !== currentUser.id) return generic;
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      return null;
    },
    async editPost(postId, text) {
      const generic = "Não foi possível salvar agora. Tente novamente.";
      const clean = text.trim();
      if (!currentUser) return generic;
      if (!clean) return "Escreva o texto da publicação.";
      const stamp = new Date().toISOString();
      if (isRemoteId(postId)) {
        const current = remotePosts.find((p) => p.id === postId);
        if (!current || current.houseId !== currentUser.id) return generic;
        const res = await remoteEditPostText(postId, clean);
        if ("error" in res) return res.error;
        // a correção única pode ter sido usada agora: pergunta de novo ao banco o que ainda é permitido
        const locks = await fetchMyPostTextLocks();
        setRemotePosts((prev) => prev.map((p) => (p.id === postId ? { ...p, content: clean, editedAt: res.editedAt, textLock: locks.get(postId) } : p)));
        return null;
      }
      const mine = posts.find((p) => p.id === postId);
      if (!mine || mine.houseId !== currentUser.id) return generic;
      setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, content: clean, editedAt: stamp } : p)));
      return null;
    },
    async setCommentsOff(postId, off) {
      const generic = "Não foi possível salvar agora. Tente novamente.";
      if (!currentUser) return generic;
      if (isRemoteId(postId)) {
        const current = remotePosts.find((p) => p.id === postId);
        if (!current || current.houseId !== currentUser.id) return generic;
        const err = await remoteSetCommentsOff(postId, off);
        if (err === null) setRemotePosts((prev) => prev.map((p) => (p.id === postId ? { ...p, commentsOff: off } : p)));
        return err;
      }
      const mine = posts.find((p) => p.id === postId);
      if (!mine || mine.houseId !== currentUser.id) return generic;
      setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, commentsOff: off } : p)));
      return null;
    },
    async setCommentHidden(postId, commentId, hidden) {
      const generic = "Não foi possível salvar agora. Tente novamente.";
      if (!currentUser) return generic;
      const flip = (p: Post): Post => (p.id === postId ? { ...p, comments: p.comments.map((c) => (c.id === commentId ? { ...c, hidden } : c)) } : p);
      if (isRemoteId(postId)) {
        const current = remotePosts.find((p) => p.id === postId);
        if (!current || current.houseId !== currentUser.id) return generic;
        const err = await remoteSetCommentHidden(commentId, hidden);
        if (err === null) setRemotePosts((prev) => prev.map(flip));
        return err;
      }
      const mine = posts.find((p) => p.id === postId);
      if (!mine || mine.houseId !== currentUser.id) return generic;
      setPosts((prev) => prev.map(flip));
      return null;
    },
    toggleLike(postId) {
      if (!currentUser) return;
      const uidNow = currentUser.id;
      const flip = (p: Post): Post => {
        if (p.id !== postId) return p;
        const has = p.likes.includes(uidNow);
        const base = p.likeCount ?? p.likes.length;
        return {
          ...p,
          likes: has ? p.likes.filter((id) => id !== uidNow) : [...p.likes, uidNow],
          likeCount: Math.max(0, base + (has ? -1 : 1)),
        };
      };
      if (isRemoteId(postId)) {
        const current = remotePosts.find((p) => p.id === postId);
        if (!current) return;
        const willLike = !current.likes.includes(uidNow);
        setRemotePosts((prev) => prev.map(flip));
        // Reverte a curtida na tela se o servidor recusar.
        void remoteSetLike(postId, uidNow, willLike).then((ok) => {
          if (!ok) setRemotePosts((prev) => prev.map(flip));
        });
        return;
      }
      setPosts((prev) => prev.map(flip));
    },
    async loadComments(postId) {
      if (!isRemoteId(postId)) return true;
      const res = await fetchPostComments(postId);
      if (!res) return false;
      setRemoteCommenters((prev) => mergeById(prev, res.commenters));
      setRemotePosts((prev) => prev.map((p) => (p.id === postId ? withLoadedComments(p, res.comments) : p)));
      return true;
    },
    commentPost(postId, text) {
      if (!currentUser) return;
      const author = currentUser.id;
      if (isRemoteId(postId)) {
        void remoteAddComment(postId, author, text).then((saved) => {
          if (!saved) return;
          setRemotePosts((prev) =>
            prev.map((p) =>
              p.id === postId
                ? withNewComment(p, { id: saved.id, userId: author, text, createdAt: saved.createdAt })
                : p
            )
          );
        });
        return;
      }
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: [...p.comments, { id: uid("c"), userId: author, text, createdAt: new Date().toISOString() }],
              }
            : p
        )
      );
    },
    buyRitual(ritualId) {
      if (!currentUser) return null;
      const rit = rituals.find((r) => r.id === ritualId);
      if (!rit || !canReserveDemoRitual(currentUser.type, rit.date, rit.vagasTotal - rit.vagasVendidas)) return null;
      const purchase: Purchase = {
        id: uid("demo_reservation"),
        ritualId,
        userId: currentUser.id,
        amount: rit.price,
        createdAt: new Date().toISOString(),
        mode: "demo",
      };
      setPurchases((prev) => [purchase, ...prev]);
      setRituals((prev) => prev.map((r) => (r.id === ritualId ? { ...r, vagasVendidas: r.vagasVendidas + 1 } : r)));
      return purchase;
    },
    applyBoost(level, days) {
      if (!currentUser || currentUser.type !== "commercial") return;
      const expiresAt = new Date(Date.now() + days * 86400 * 1000).toISOString();
      if (isSupabaseConfigured) {
        setRemoteUser((prev) => (prev && prev.type === "commercial" ? { ...prev, boost: { level, expiresAt } } : prev));
        return;
      }
      setUsers((prev) => prev.map((u) => (u.id === currentUser.id && u.type === "commercial" ? { ...u, boost: { level, expiresAt } } : u)));
    },
    applyHighlight(scope, days) {
      if (!currentUser || currentUser.type !== "commercial") return;
      const expiresAt = new Date(Date.now() + days * 86400 * 1000).toISOString();
      if (isSupabaseConfigured) {
        setRemoteUser((prev) => (prev && prev.type === "commercial" ? { ...prev, highlight: { scope, expiresAt } } : prev));
        return;
      }
      setUsers((prev) => prev.map((u) => (u.id === currentUser.id && u.type === "commercial" ? { ...u, highlight: { scope, expiresAt } } : u)));
    },
    sendMessage(toUserId, text) {
      const normalizedText = text.trim();
      if (!canSendDemoMessage(currentUser?.id, toUserId, normalizedText, allUsers.some((u) => u.id === toUserId))) {
        return false;
      }
      if (!currentUser) return false;

      const now = new Date().toISOString();
      const message: Message = {
        id: uid("m"),
        from: currentUser.id,
        to: toUserId,
        text: normalizedText,
        createdAt: now,
      };
      const newConversation: Conversation = {
        id: uid("conv"),
        participantIds: [currentUser.id, toUserId],
        messages: [message],
        updatedAt: now,
      };

      setConversations((prev) => mergeDemoMessage(prev, message, newConversation));
      return true;
    },
    getConversationWith(otherId) {
      if (!currentUser) return null;
      return exposed.conversations.find(
        (c) => c.participantIds.includes(currentUser.id) && c.participantIds.includes(otherId)
      ) ?? null;
    },
    getHouse(id) {
      const u = allUsers.find((x) => x.id === id);
      return u && u.type === "commercial" ? (u as HouseUser) : null;
    },
    getUser(id) {
      return allUsers.find((x) => x.id === id) ?? null;
    },
    async updateUser(patch) {
      if (!currentUser) return false;
      if (isSupabaseConfigured) {
        const saved = await remoteUpdateProfile(currentUser.id, patch);
        if (saved) setRemoteUser((prev) => (prev ? ({ ...prev, ...patch } as User) : prev));
        return saved;
      }
      setUsers((prev) => prev.map((u) => (u.id === currentUser.id ? ({ ...u, ...patch } as User) : u)));
      return true;
    },
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
