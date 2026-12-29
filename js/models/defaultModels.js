/*!
 * OM-84 Studio — Modelos por defecto embebidos (T2.1 + T3.1)
 *
 * Respaldo automático para ejecución offline / file://:
 *   - DEFAULT_HARMONICS: copia exacta de assets/models/om84-harmonics.json
 *   - DEFAULT_NEURAL_WEIGHTS: copia exacta de assets/models/om84-neural-weights.json
 *   - loadHarmonicsModel(url): intenta fetch(url) y cae silenciosamente a DEFAULT_HARMONICS
 *   - loadNeuralWeights(url): intenta fetch(url) y cae silenciosamente a DEFAULT_NEURAL_WEIGHTS
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniDefaultModels = { ..., loadNeuralWeights }
 *   - Node.js:   module.exports = { ..., loadNeuralWeights }
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniDefaultModels = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var HARMONICS_URL = 'assets/models/om84-harmonics.json';
  var HARMONIC_COUNT = 32;
  var TIMBRE_NAMES = ['chordOrgan', 'harpVoice1', 'harpVoice2', 'soloKeyboard', 'autoBass'];
  var VOICING_KEYS = [
    'chordFilterHz',
    'harpFilterMultStart',
    'harpFilterMultEnd',
    'harpFilterQ',
    'outputLowCutHz',
    'outputHighCutHz',
  ];

  function freezeTimbres(timbres) {
    Object.keys(timbres).forEach(function (name) {
      Object.freeze(timbres[name].real);
      Object.freeze(timbres[name].imag);
      Object.freeze(timbres[name]);
    });
    return Object.freeze(timbres);
  }

  // INVARIANT: debe permanecer idéntico en valores y estructura a om84-harmonics.json.
  var DEFAULT_HARMONICS = (function () {
    var timbres = freezeTimbres({
      chordOrgan: {
        real: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        imag: [0.0, 1.0, 0.0175, 0.333333, 0.00875, 0.2, 0.005833, 0.142857, 0.004375, 0.111111, 0.0035, 0.090909, 0.002917, 0.076923, 0.0025, 0.066667, 0.002188, 0.058824, 0.001944, 0.052632, 0.00175, 0.047619, 0.001591, 0.043478, 0.001458, 0.04, 0.001346, 0.037037, 0.00125, 0.034483, 0.001167, 0.032258],
      },
      harpVoice1: {
        real: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        imag: [0.0, 1.0, 1.74153, 0.312205, 0.311327, 0.064444, 0.258536, 0.030457, 0.033729, 0.021546, 0.037399, 0.013288, 0.011754, 0.007982, 0.014142, 0.006312, 0.007916, 0.007712, 0.006362, 0.006056, 0.005997, 0.006648, 0.007912, 0.005124, 0.004384, 0.001958, 0.003868, 0.001918, 0.003752, 0.00347, 0.000369, 0.000449],
      },
      harpVoice2: {
        real: [0.0, 0.0, 0.0, 0.012, 0.0, -0.008, 0.0, 0.005, 0.0, 0.002, 0.0, -0.001, 0.0, 0.0005, 0.0, 0.0002, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        imag: [0.0, 0.85, 0.04, 0.55, 0.03, 0.3, 0.025, 0.18, 0.02, 0.06, 0.015, 0.04, 0.01, 0.025, 0.008, 0.015, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
      },
      soloKeyboard: {
        real: [0.0, 0.0, 0.012, -0.006, 0.005, 0.003, -0.002, 0.0015, 0.001, 0.0006, -0.0004, 0.0003, 0.0002, 0.0001, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        imag: [0.0, 0.92, 0.35, 0.22, 0.1, 0.07, 0.045, 0.03, 0.02, 0.013, 0.009, 0.006, 0.004, 0.0025, 0.0015, 0.001, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
      },
      autoBass: {
        real: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        imag: [0.0, 1.0, 0.52, 0.34, 0.18, 0.1, 0.05, 0.025, 0.012, 0.006, 0.003, 0.001, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
      },
    });
    var harpVoice1Zones = freezeTimbres({
      low: {
        real: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        imag: [0.0, 1.0, 0.395232, 0.41325, 0.195606, 0.175651, 0.096545, 0.089399, 0.053759, 0.050626, 0.030652, 0.030739, 0.019044, 0.0196, 0.012342, 0.012995, 0.008069, 0.008892, 0.005722, 0.006222, 0.004269, 0.004438, 0.002906, 0.003235, 0.002718, 0.002404, 0.001567, 0.001815, 0.00132, 0.001385, 0.000912, 0.00107],
      },
      mid: {
        real: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        imag: [0.0, 1.0, 0.266223, 0.190685, 0.079048, 0.06347, 0.03051, 0.027071, 0.014661, 0.013268, 0.007254, 0.007102, 0.004205, 0.004064, 0.002376, 0.002449, 0.001378, 0.001532, 0.00095, 0.001006, 0.000687, 0.000668, 0.00042, 0.000466, 0.000388, 0.000315, 0.000206, 0.000232, 0.000181, 0.000167, 0.000114, 0.000129],
      },
      high: {
        real: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        imag: [0.0, 1.0, 0.121464, 0.070426, 0.018046, 0.014239, 0.00477, 0.004233, 0.001528, 0.001555, 0.000679, 0.000723, 0.000355, 0.000385, 0.000232, 0.000213, 0.000108, 0.000137, 9.7e-05, 9e-05, 6.9e-05, 6.5e-05, 5.3e-05, 4.1e-05, 2.6e-05, 3.7e-05, 3.8e-05, 3.2e-05, 4.7e-05, 2.9e-05, 2.4e-05, 2.2e-05],
      },
    });
    return Object.freeze({
      chordOrgan: timbres.chordOrgan,
      harpVoice1: timbres.harpVoice1,
      harpVoice2: timbres.harpVoice2,
      soloKeyboard: timbres.soloKeyboard,
      autoBass: timbres.autoBass,
      harpVoice1Zones: harpVoice1Zones,
      voicing: Object.freeze({
        chordFilterHz: 3200,
        harpFilterMultStart: 14.0,
        harpFilterMultEnd: 12.0,
        harpFilterQ: 0.707,
        outputLowCutHz: 25,
        outputHighCutHz: 16000,
      }),
    });
  })();

  // === Pesos neuronales GRU residual (T3.1) ==================================

  var NEURAL_WEIGHTS_URL = 'assets/models/om84-neural-weights.json';
  var NEURAL_WEIGHTS_FORMAT = 'om84-gru-rtneural-v1';
  var NEURAL_HIDDEN_SIZE = 8;

  // INVARIANT: debe permanecer idéntico en valores y estructura a om84-neural-weights.json.
  // y = x + drive * mix * dense(h_t); GRU de 8 unidades con radio espectral < 0.85.
  var DEFAULT_NEURAL_WEIGHTS = (function () {
    var raw = {
      format: "om84-gru-rtneural-v1",
      sampleRate: 44100,
      hiddenSize: 8,
      residual: true,
      preGain: 1.0,
      postGain: 1.0,
      mix: 0.006678210571408272,
      W_z: [
        [1.6813788761282922e-07],
        [1.0748753084044438e-05],
        [-6.342833785311086e-06],
        [3.029962272194098e-07],
        [8.97226891538594e-06],
        [0.0003015348338522017],
        [8.409429597122653e-09],
        [6.05103150519426e-06]
      ],
      U_z: [
        [3.3935143584074012e-09, -2.9168865012252354e-07, -2.3029736340163254e-08, 1.8556552561221906e-07, 3.89560241842446e-08, -8.7218586486415e-06, -2.8067683288668377e-08, -3.3255545872634684e-07],
        [-3.014638787135482e-05, -2.7678082915372215e-05, -5.195505137223222e-10, 2.273615973535925e-05, -7.14872996354643e-08, -1.1771812324923303e-07, -8.914623350619877e-08, 5.675668148796831e-07],
        [-2.4794900355118443e-07, 0.001838863012380898, -3.0746810807613656e-05, -1.8604408680289453e-08, 3.4779230190906674e-05, 1.9583643040554932e-10, 3.236454881871964e-09, 8.366846486751456e-06],
        [-0.0006343539571389556, -2.5398446723556845e-06, -3.0719624533048773e-07, -0.00017003055836539716, -3.1171717296274437e-07, 8.066711598075926e-05, -7.337901593018614e-07, 3.7578621459033457e-07],
        [3.271778334368314e-11, 5.719507498724852e-07, 4.888729421281823e-10, 3.230434231227264e-06, 1.4171853763400577e-05, 6.905023474246264e-05, 1.3814743397233542e-05, 2.2515523596666753e-05],
        [-3.212875521185765e-10, 3.1553650803317623e-09, 1.3539638743509386e-08, 1.3683198574199196e-08, -9.169079362436605e-08, -3.943747106660567e-09, 1.9055130737188897e-11, -1.6363402721708553e-07],
        [5.053650056652259e-06, -5.0933852691059656e-09, 7.159441395288013e-08, -6.359238614095375e-05, -2.1207140488144205e-09, -6.116640971498555e-09, 2.0263881683746376e-09, 1.9946768681222693e-09],
        [3.450227450230159e-05, -1.3494434736305294e-10, -1.3861316539021118e-08, 3.377874963916838e-05, -8.504595427893946e-08, 1.2361041626718361e-05, -2.1873118384974077e-05, 2.921824489021674e-07]
      ],
      b_z: [-2.9769368171691895, 3.0515005588531494, 3.3160321712493896, -1.7309430837631226, 3.542583703994751, 5.484832286834717, 1.5172960758209229, 5.469065189361572],
      W_r: [
        [3.150725557191092e-12],
        [-7.448748284843987e-10],
        [-3.4700129054876516e-12],
        [1.7344145564202051e-10],
        [6.481389647206015e-09],
        [3.5950638022086423e-09],
        [5.965048593958855e-11],
        [1.6420101944802923e-09]
      ],
      U_r: [
        [-3.524710731617198e-11, 2.5643681622611325e-10, 7.209322982343336e-12, -1.5055945856365383e-12, 3.066184459110666e-11, -1.88007262535983e-10, 2.2544332720086935e-11, 2.1382054113394666e-11],
        [-3.243518509332688e-10, -1.0544417783364679e-08, -1.7067523783165228e-10, 7.142722524555722e-10, 1.3371145302087939e-09, -8.81174155864528e-09, -1.5464425295874662e-09, -2.4497639472542687e-09],
        [-2.0930035048855045e-12, 2.4683668303771e-11, -5.3766930821876405e-14, 3.838211432710681e-12, 3.63522688513751e-13, 4.253678572568864e-12, -8.406747520339763e-12, -2.014326552779444e-11],
        [9.150253887924009e-10, 3.370450807338443e-09, 9.818162949315479e-11, 8.877797941231336e-10, 2.218009526044895e-10, 2.705194290797408e-09, 1.6584314477263717e-10, 9.803053924173355e-10],
        [4.5989276276081625e-10, 8.461022854566735e-11, 2.179207552258089e-12, -7.717266409246193e-11, 3.0968910161993657e-12, 5.5401877530059096e-11, -9.991563132416559e-12, 0.00024181368644349277],
        [-2.9536409429375965e-10, -1.1718404024918527e-08, -1.5214174364786004e-10, 2.0426824676178512e-09, 4.129190878110478e-10, -4.787584995114003e-09, -1.6317336370974544e-10, -3.6318879015340144e-09],
        [2.6893464885602292e-11, 2.063444415334459e-10, 1.9861090203021625e-11, 8.543924595594277e-11, 2.414921995014252e-12, 4.929046615309574e-10, 4.216422350156179e-11, 5.352265072117168e-12],
        [2.4391916264576707e-10, 2.4303801193781283e-09, -2.3750874530992228e-11, -1.6531956359422395e-10, 1.5351735160873403e-10, 1.0116173454477462e-09, -1.0345047041226962e-10, 4.6413095589059594e-10]
      ],
      b_r: [1.6356955766677856, 1.1705070734024048, 2.0137434005737305, 1.1983848810195923, 2.28753399848938, 0.7352588772773743, 2.044215202331543, 1.5158705711364746],
      W_h: [
        [8.101423190964852e-06],
        [5.560357021749951e-05],
        [-1.0890973953792127e-06],
        [2.01064431166742e-05],
        [-1.0099986866407562e-05],
        [-5.724377842852846e-06],
        [2.7501587283040863e-06],
        [-3.105074574705213e-05]
      ],
      U_h: [
        [9.818037369768717e-07, -7.114222171367146e-06, -3.511891009111423e-07, -5.4437705330201425e-06, -1.1731218364730012e-05, 2.000329550355673e-05, -4.7922253543219995e-06, -6.732708698109491e-06],
        [2.3951408365974203e-05, -7.031541463220492e-05, -4.100474143342581e-06, -6.486433267127723e-05, -2.326692992937751e-05, 9.453815437154844e-05, -3.406580799492076e-05, 1.584307028679177e-05],
        [-6.255725566006731e-06, 7.1222348196897656e-06, -8.701058504811954e-07, 1.6552930901525542e-05, -5.575966497417539e-07, -2.6174791855737567e-05, -2.548466682128492e-06, 1.1070505934185348e-05],
        [-5.685880751116201e-06, 3.996413215645589e-05, 2.5919423478626413e-06, 0.00010394824494142085, -1.855942355177831e-05, 5.992825663270196e-06, 4.669533154810779e-05, 3.761897824006155e-05],
        [1.0700260872908984e-06, -5.706590400222922e-06, -3.1043020953802625e-07, -4.716944658866851e-06, -3.8594328088947805e-07, 6.9117077146074735e-06, -1.8404311958875041e-06, 1.9489632904878817e-05],
        [3.303242556285113e-05, 0.00015306370914913714, 7.834412826923653e-06, 3.154121441184543e-05, -1.0636784281814471e-05, -5.4208285291679204e-05, -1.2103538210794795e-05, 6.806293094996363e-05],
        [5.5535401770612225e-06, 1.5705771829743753e-06, -1.362933943482858e-07, -4.17706314692623e-06, -3.894779638358159e-06, 6.885443781357026e-06, -5.742117082263576e-06, -6.7742089413513895e-06],
        [-9.352773304271977e-06, -1.4636950254498515e-05, -5.310643018674455e-07, 1.915704160637688e-05, 7.92672835814301e-06, -1.4708327398693655e-05, 1.245163002749905e-05, 5.259017598291393e-06]
      ],
      b_h: [0.06901044398546219, -0.6083582639694214, -0.02791573479771614, -0.1945151835680008, -0.05350542813539505, 0.3458382189273834, -0.08312010765075684, -0.1352306455373764],
      W_d: [
        [-0.0026670484803617, -0.001270456938073039, 0.00042097721598111093, 0.004768174607306719, 0.002300939289852977, -0.00560653954744339, 0.001296237693168223, 0.005141482688486576]
      ],
      b_d: [-0.003998066298663616]
    };
    return deepFreeze(raw);
  })();

  function deepFreeze(value) {
    if (value && typeof value === 'object') {
      Object.keys(value).forEach(function (key) {
        deepFreeze(value[key]);
      });
      Object.freeze(value);
    }
    return value;
  }

  function isFiniteMatrix(matrix, rows, cols) {
    if (!Array.isArray(matrix) || matrix.length !== rows) return false;
    for (var r = 0; r < rows; r++) {
      var row = matrix[r];
      if (!Array.isArray(row) || row.length !== cols) return false;
      for (var c = 0; c < cols; c++) {
        if (typeof row[c] !== 'number' || !Number.isFinite(row[c])) return false;
      }
    }
    return true;
  }

  function isFiniteVector(vector, length) {
    if (!Array.isArray(vector) || vector.length !== length) return false;
    for (var i = 0; i < length; i++) {
      if (typeof vector[i] !== 'number' || !Number.isFinite(vector[i])) return false;
    }
    return true;
  }

  var NEURAL_INPUT_MATRIX_KEYS = ['W_z', 'W_r', 'W_h'];
  var NEURAL_HIDDEN_MATRIX_KEYS = ['U_z', 'U_r', 'U_h'];
  var NEURAL_HIDDEN_VECTOR_KEYS = ['b_z', 'b_r', 'b_h'];

  function isValidNeuralWeights(model) {
    if (!model || typeof model !== 'object' || Array.isArray(model)) return false;
    if (model.format !== NEURAL_WEIGHTS_FORMAT) return false;
    if (model.hiddenSize !== NEURAL_HIDDEN_SIZE) return false;
    if (model.residual !== true) return false;
    if (typeof model.sampleRate !== 'number' || !Number.isFinite(model.sampleRate) || model.sampleRate <= 0) return false;
    if (typeof model.preGain !== 'number' || !Number.isFinite(model.preGain) || model.preGain <= 0) return false;
    if (typeof model.postGain !== 'number' || !Number.isFinite(model.postGain) || model.postGain <= 0) return false;
    if (typeof model.mix !== 'number' || !Number.isFinite(model.mix)) return false;

    var h = NEURAL_HIDDEN_SIZE;
    for (var i = 0; i < NEURAL_INPUT_MATRIX_KEYS.length; i++) {
      if (!isFiniteMatrix(model[NEURAL_INPUT_MATRIX_KEYS[i]], h, 1)) return false;
    }
    for (var j = 0; j < NEURAL_HIDDEN_MATRIX_KEYS.length; j++) {
      if (!isFiniteMatrix(model[NEURAL_HIDDEN_MATRIX_KEYS[j]], h, h)) return false;
    }
    for (var k = 0; k < NEURAL_HIDDEN_VECTOR_KEYS.length; k++) {
      if (!isFiniteVector(model[NEURAL_HIDDEN_VECTOR_KEYS[k]], h)) return false;
    }
    if (!isFiniteMatrix(model.W_d, 1, h)) return false;
    if (!isFiniteVector(model.b_d, 1)) return false;
    return true;
  }

  function cloneNeuralWeights(model) {
    var copy = {};
    Object.keys(model).forEach(function (key) {
      var value = model[key];
      copy[key] = Array.isArray(value)
        ? value.map(function (item) { return Array.isArray(item) ? item.slice() : item; })
        : value;
    });
    return copy;
  }

  function defaultWeightsCopy() {
    return cloneNeuralWeights(DEFAULT_NEURAL_WEIGHTS);
  }

  /**
   * Carga los pesos neuronales GRU desde `url` mediante fetch().
   * En file://, sin red o con JSON inválido devuelve una copia de DEFAULT_NEURAL_WEIGHTS.
   *
   * @param {string} [url='assets/models/om84-neural-weights.json']
   * @returns {Promise<Object>} Pesos GRU válidos (nunca rechaza).
   */
  function loadNeuralWeights(url) {
    var targetUrl = typeof url === 'string' && url.length > 0 ? url : NEURAL_WEIGHTS_URL;
    var isFileContext = false;

    try {
      if (typeof location !== 'undefined' && location && location.protocol === 'file:') {
        isFileContext = true;
      }
      if (/^file:/i.test(targetUrl)) isFileContext = true;
    } catch (err) {
      isFileContext = true;
    }

    if (isFileContext || typeof fetch !== 'function') {
      return Promise.resolve(defaultWeightsCopy());
    }

    var request;
    try {
      request = fetch(targetUrl, { cache: 'no-store' });
    } catch (err) {
      return Promise.resolve(defaultWeightsCopy());
    }

    if (!request || typeof request.then !== 'function') {
      return Promise.resolve(defaultWeightsCopy());
    }

    return request
      .then(function (response) {
        if (!response || !response.ok) throw new Error('Respuesta HTTP no válida');
        return response.json();
      })
      .then(function (data) {
        if (!isValidNeuralWeights(data)) throw new Error('Pesos neuronales inválidos');
        return data;
      })
      .catch(function () {
        // Fallback silencioso (file://, sin red o JSON corrupto): no ensuciar consola.
        return defaultWeightsCopy();
      });
  }

  function cloneHarmonics(model) {
    var copy = {};
    TIMBRE_NAMES.forEach(function (name) {
      copy[name] = {
        real: model[name].real.slice(),
        imag: model[name].imag.slice(),
      };
    });
    copy.voicing = {};
    VOICING_KEYS.forEach(function (key) {
      copy.voicing[key] = model.voicing[key];
    });
    if (model.harpVoice1Zones && typeof model.harpVoice1Zones === 'object') {
      copy.harpVoice1Zones = {};
      ['low', 'mid', 'high'].forEach(function (z) {
        if (model.harpVoice1Zones[z]) {
          copy.harpVoice1Zones[z] = {
            real: model.harpVoice1Zones[z].real.slice(),
            imag: model.harpVoice1Zones[z].imag.slice(),
          };
        }
      });
    }
    return copy;
  }

  function isValidHarmonicsModel(model) {
    if (!model || typeof model !== 'object' || Array.isArray(model)) return false;

    for (var i = 0; i < TIMBRE_NAMES.length; i++) {
      var timbre = model[TIMBRE_NAMES[i]];
      if (!timbre || typeof timbre !== 'object') return false;
      var parts = ['real', 'imag'];
      for (var p = 0; p < parts.length; p++) {
        var coeffs = timbre[parts[p]];
        if (!Array.isArray(coeffs) || coeffs.length !== HARMONIC_COUNT) return false;
        for (var c = 0; c < coeffs.length; c++) {
          if (typeof coeffs[c] !== 'number' || !Number.isFinite(coeffs[c])) return false;
        }
        if (coeffs[0] !== 0) return false;
      }
    }

    if (!model.voicing || typeof model.voicing !== 'object') return false;
    for (var v = 0; v < VOICING_KEYS.length; v++) {
      var value = model.voicing[VOICING_KEYS[v]];
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return false;
    }
    return true;
  }

  function defaultCopy() {
    return cloneHarmonics(DEFAULT_HARMONICS);
  }

  /**
   * Carga los perfiles armónicos desde `url` mediante fetch().
   * Si no hay red, falla el fetch, el JSON es inválido o el contexto es file://,
   * devuelve silenciosamente una copia de DEFAULT_HARMONICS.
   *
   * @param {string} [url='assets/models/om84-harmonics.json']
   * @returns {Promise<Object>} Modelo armónico válido (nunca rechaza).
   */
  function loadHarmonicsModel(url) {
    var targetUrl = typeof url === 'string' && url.length > 0 ? url : HARMONICS_URL;
    var isFileContext = false;

    try {
      if (typeof location !== 'undefined' && location && location.protocol === 'file:') {
        isFileContext = true;
      }
      if (/^file:/i.test(targetUrl)) isFileContext = true;
    } catch (err) {
      isFileContext = true;
    }

    if (isFileContext || typeof fetch !== 'function') {
      return Promise.resolve(defaultCopy());
    }

    var request;
    try {
      request = fetch(targetUrl, { cache: 'no-store' });
    } catch (err) {
      return Promise.resolve(defaultCopy());
    }

    if (!request || typeof request.then !== 'function') {
      return Promise.resolve(defaultCopy());
    }

    return request
      .then(function (response) {
        if (!response || !response.ok) throw new Error('Respuesta HTTP no válida');
        return response.json();
      })
      .then(function (data) {
        if (!isValidHarmonicsModel(data)) throw new Error('Modelo armónico inválido');
        return data;
      })
      .catch(function () {
        // Fallback silencioso (file://, sin red o JSON corrupto): no ensuciar consola.
        return defaultCopy();
      });
  }

  return {
    HARMONICS_URL: HARMONICS_URL,
    HARMONIC_COUNT: HARMONIC_COUNT,
    DEFAULT_HARMONICS: DEFAULT_HARMONICS,
    isValidHarmonicsModel: isValidHarmonicsModel,
    loadHarmonicsModel: loadHarmonicsModel,
    NEURAL_WEIGHTS_URL: NEURAL_WEIGHTS_URL,
    NEURAL_WEIGHTS_FORMAT: NEURAL_WEIGHTS_FORMAT,
    NEURAL_HIDDEN_SIZE: NEURAL_HIDDEN_SIZE,
    DEFAULT_NEURAL_WEIGHTS: DEFAULT_NEURAL_WEIGHTS,
    isValidNeuralWeights: isValidNeuralWeights,
    loadNeuralWeights: loadNeuralWeights,
  };
});
