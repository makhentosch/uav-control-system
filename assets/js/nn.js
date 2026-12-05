/* nn.js — гибридная нейросеть CNN–LSTM на TensorFlow.js (обучение прямо в браузере) */
(function () {
  'use strict';
  const NN = {
    available() { return typeof tf !== 'undefined'; },
    // уступить поток браузеру (перерисовка), не завися от таймеров фоновой вкладки
    yieldNow() { return new Promise(r => { const ch = new MessageChannel(); ch.port1.onmessage = () => r(); ch.port2.postMessage(0); }); },

    /* Conv1D извлекает локальные признаки во временном окне, LSTM — долгосрочные зависимости */
    build({ seqLen, nFeat, nOut, filters = 16, kernel = 3, units = 32, lr = 0.005, seed = 7 }) {
      const init = () => tf.initializers.glorotUniform({ seed: seed++ });
      const model = tf.sequential();
      model.add(tf.layers.conv1d({ inputShape: [seqLen, nFeat], filters, kernelSize: kernel, padding: 'same', activation: 'relu', kernelInitializer: init() }));
      model.add(tf.layers.conv1d({ filters, kernelSize: kernel, padding: 'same', activation: 'relu', kernelInitializer: init() }));
      model.add(tf.layers.lstm({ units, returnSequences: false, kernelInitializer: init(), recurrentInitializer: tf.initializers.orthogonal({ seed: seed++ }) }));
      model.add(tf.layers.dense({ units: 16, activation: 'relu', kernelInitializer: init() }));
      model.add(tf.layers.dense({ units: nOut, kernelInitializer: init() }));
      model.compile({ optimizer: tf.train.adam(lr), loss: 'meanSquaredError' });
      return model;
    },

    paramCount(model) { return model.countParams(); },

    async train(model, X, Y, { epochs = 30, batchSize = 32, validationSplit = 0.15, onEpoch } = {}) {
      const xs = tf.tensor3d(X), ys = tf.tensor2d(Y);
      const hist = { loss: [], val: [] };
      await model.fit(xs, ys, {
        epochs, batchSize, validationSplit, shuffle: true, yieldEvery: 'never',
        callbacks: { onEpochEnd: async (ep, logs) => { hist.loss.push(logs.loss); hist.val.push(logs.val_loss); if (onEpoch) onEpoch(ep, logs, hist); await NN.yieldNow(); } }
      });
      xs.dispose(); ys.dispose();
      return hist;
    },

    predict(model, X) {
      return tf.tidy(() => model.predict(tf.tensor3d(X)).arraySync());
    },

    /* нарезка ряда на окна: series — массив векторов признаков */
    windows(series, seqLen, horizon, targetFn) {
      const X = [], Y = [];
      for (let i = 0; i + seqLen + horizon - 1 < series.length; i++) {
        X.push(series.slice(i, i + seqLen));
        Y.push(targetFn(i + seqLen, i));
      }
      return { X, Y };
    },

    unavailableMessage(el) {
      el.innerHTML = '<p class="note">TensorFlow.js не загрузился (нет доступа к CDN). Для обучения CNN–LSTM в браузере нужен интернет. Эталонная реализация на Python: <code>python/methods_cnn_lstm_ekf.py</code>.</p>';
    }
  };
  window.NN = NN;
})();
