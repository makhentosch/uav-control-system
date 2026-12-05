"""Этап 3. Управление полётом: каскадный PID и обучение политики PPO (stable-baselines3)."""
import numpy as np
import gymnasium as gym
from gymnasium import spaces


class PID:
    def __init__(self, kp, ki, kd, i_limit=25.0):
        self.kp, self.ki, self.kd, self.i_limit, self.i = kp, ki, kd, i_limit, 0.0

    def __call__(self, err, d_err, dt):
        self.i = float(np.clip(self.i + err * dt, -self.i_limit, self.i_limit))   # anti-windup
        return self.kp * err + self.ki * self.i + self.kd * d_err


class TrackEnv(gym.Env):
    """Среда для PPO: точечная модель дрона, ветер с порывами, опорная точка движется по окружности."""
    def __init__(self, radius=110.0, v_ref=10.0, wind=6.0, dt=0.1):
        super().__init__()
        self.r, self.v, self.wind, self.dt = radius, v_ref, wind, dt
        self.observation_space = spaces.Box(-np.inf, np.inf, shape=(8,), dtype=np.float32)
        self.action_space = spaces.Box(-1.0, 1.0, shape=(2,), dtype=np.float32)   # ускорение / 6.5 м/с²

    def _ref(self, t):
        w = self.v / self.r
        return np.array([self.r * np.cos(w * t), self.r * np.sin(w * t)]), self.v * np.array([-np.sin(w * t), np.cos(w * t)])

    def _obs(self):
        p_ref, v_ref = self._ref(self.t)
        return np.r_[p_ref - self.p, v_ref - self.vel, self.gust, self.vel].astype(np.float32)

    def reset(self, seed=None, options=None):
        super().reset(seed=seed)
        self.t, self.p, self.vel, self.gust = 0.0, np.array([self.r, 0.0]), np.zeros(2), np.zeros(2)
        return self._obs(), {}

    def step(self, action):
        a = np.clip(action, -1, 1) * 6.5
        self.gust += -self.gust / 3 * self.dt + 1.4 * np.sqrt(2 * self.dt / 3) * self.np_random.normal(size=2)
        wind = np.array([self.wind * 0.87, -self.wind * 0.5]) + self.gust
        self.vel += (a + 0.3 * (wind - self.vel)) * self.dt
        self.p += self.vel * self.dt
        self.t += self.dt
        err = np.linalg.norm(self._ref(self.t)[0] - self.p)
        reward = -err - 0.01 * float(a @ a)
        return self._obs(), reward, err > 60, self.t > 70, {}


def run_pid(kp=1.2, ki=0.12, kd=2.2):
    env, (pid_e, pid_n) = TrackEnv(), (PID(kp, ki, kd), PID(kp, ki, kd))
    obs, _ = env.reset(seed=1)
    errs = []
    for _ in range(700):
        a = np.array([pid_e(obs[0], obs[2], env.dt), pid_n(obs[1], obs[3], env.dt)]) / 6.5
        obs, _, term, trunc, _ = env.step(a)
        errs.append(np.hypot(obs[0], obs[1]))
        if term or trunc:
            break
    return float(np.sqrt(np.mean(np.square(errs))))


if __name__ == "__main__":
    print("PID: СКО ошибки слежения %.2f м" % run_pid())
    try:
        from stable_baselines3 import PPO
        model = PPO("MlpPolicy", TrackEnv(), learning_rate=3e-4, n_steps=2048, batch_size=256,
                    clip_range=0.2, gamma=0.99, verbose=0)
        model.learn(total_timesteps=300_000)          # офлайн-обучение в симуляторе
        env = TrackEnv()
        obs, _ = env.reset(seed=1)
        errs = []
        for _ in range(700):
            action, _ = model.predict(obs, deterministic=True)
            obs, _, term, trunc, _ = env.step(action)
            errs.append(np.hypot(obs[0], obs[1]))
            if term or trunc:
                break
        print("PPO: СКО ошибки слежения %.2f м" % np.sqrt(np.mean(np.square(errs))))
        model.save("ppo_uav_tracking")
    except ImportError:
        print("stable-baselines3 не установлен: pip install stable-baselines3")
