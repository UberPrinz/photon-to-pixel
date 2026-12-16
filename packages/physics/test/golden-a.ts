import * as camera from '../src/camera/index.ts';
import { BAKER_DOUBLE_GAUSS_50MM, RAD_PER_DEG } from '../src/data/index.ts';
import * as optics from '../src/optics/index.ts';
import type { GoldenRegistry } from './golden-registry.ts';

type Inputs = Readonly<Record<string, unknown>>;

// The fixtures are static repository inputs. These accessors keep the registry's
// unknown-valued API out of the numerical adapters.
const num = (inputs: Inputs, key: string) => inputs[key] as number;
const nums = (inputs: Inputs, key: string) => inputs[key] as readonly number[];

function gaussTests(inputs: Inputs) {
  const [, dLine_nm] = nums(inputs, 'wavelengths_nm');
  const d = optics.doubleGaussParaxial(dLine_nm);
  const nominal = optics.doubleGaussParaxial(dLine_nm, { nominal: true });
  const baker = optics.paraxialLens(BAKER_DOUBLE_GAUSS_50MM, dLine_nm!);
  const cardinal = nums(inputs, 'wavelengths_nm').map(wavelength_nm => {
    const result = optics.doubleGaussParaxial(wavelength_nm);
    return [result.EFL_mm, result.BFL_mm, result.imageZ_mm, result.petzval_mm_inv] as const;
  });
  return {
    cardinal,
    dLine: {
      FFL_mm: d.FFL_mm, H1_mm: d.H1_mm, H2_mm: d.H2_mm,
      entranceZ_mm: d.entranceZ_mm, entranceMagnification: d.entranceMagnification, entranceDiameter_mm: d.entranceDiameter_mm,
      exitZ_mm: d.exitZ_mm, exitMagnification: d.exitMagnification, exitDiameter_mm: d.exitDiameter_mm,
      fNumber: d.fNumber, petzvalRadius_mm: -1 / d.petzval_mm_inv,
    },
    axialColor_mm: cardinal[2]![2] - cardinal[0]![2],
    nominal: [nominal.EFL_mm, nominal.BFL_mm],
    baker: [baker.EFL_mm, baker.BFL_mm],
    axial: nums(inputs, 'heights_mm').map(height_mm => {
      const { BFL_mm, LSA_mm } = optics.doubleGaussAxial(height_mm, dLine_nm);
      return [BFL_mm, LSA_mm];
    }),
    field: nums(inputs, 'field_deg').map(field_deg => {
      const rays = nums(inputs, 'pupilHeights_mm').map(height_mm => optics.doubleGaussField(field_deg, height_mm, dLine_nm));
      const idealY_mm = d.EFL_mm * Math.tan(field_deg * RAD_PER_DEG);
      return {
        imageY_mm: rays.map(ray => ray.image_mm?.[1] ?? null),
        clippedAt: rays.map(ray => ray.trace.surface),
        idealY_mm,
        distortion_pct: idealY_mm === 0 ? 0 : 100 * (rays[1]!.image_mm![1] / idealY_mm - 1),
      };
    }),
  };
}

function emvaFixture(inputs: Inputs) {
  const modes = inputs.modes as Record<string, Inputs>;
  return Object.fromEntries(Object.entries(modes).map(([mode, settings]) => {
    const sensor: camera.EmvaSensor = {
      quantumEfficiency: num(inputs, 'eta'), saturation_e: num(settings, 'mu_e_sat'),
      readNoise_e: num(settings, 'sigma_d'), gain_DN_per_e: num(settings, 'K'),
      quantizationVariance_DN2: num(inputs, 'sigma_q2'),
    };
    const d = camera.emva1288(sensor, 0);
    const snrAt = (photons: number) => camera.emva1288(sensor, photons).temporalSnr;
    return [mode, {
      mu_p_sat: d.saturation_photons, sigma_y_dark2: d.darkVariance_DN2,
      mu_e_min: d.threshold_e, mu_p_min: d.threshold_photons, DR_ratio: d.dynamicRange,
      DR_dB: d.dynamicRange_dB, DR_stops: d.dynamicRange_stops, SNR_max: d.shotLimitedPeakSnr,
      SNR_at_10ph: snrAt(10), SNR_at_100ph: snrAt(100), SNR_at_1000ph: snrAt(1000), SNR_at_10000ph: snrAt(10000),
    }];
  }));
}

export const goldenA: GoldenRegistry = {
  'optics/blackbody#photonEnergy_J': i => ({
    energy_J: nums(i, 'wavelengths_nm').map(optics.photonEnergy_J),
    energy_eV: nums(i, 'wavelengths_nm').map(optics.photonEnergy_eV),
    flux_lm: nums(i, 'fluxWavelengths_nm').map(wavelength_nm => optics.luminousFlux_lm(num(i, 'radiantPower_W'), wavelength_nm)),
  }),
  'optics/blackbody#blackbodyRadiance_W_sr_m2_nm': i => {
    const temperatures = nums(i, 'temperatures_K');
    return {
      peak_nm: temperatures.map(optics.wienPeak_nm),
      radiance_W_sr_m2_nm: temperatures.map(T => optics.blackbodyRadiance_W_sr_m2_nm(num(i, 'wavelength_nm'), T)),
      xy: temperatures.map(T => optics.xyzToXy(optics.spectrumToTristimulus(
        nm => optics.blackbodyRadiance_W_sr_m2_nm(nm, T), optics.wavelengthToXyzWyman,
        num(i, 'start_nm'), num(i, 'end_nm'), num(i, 'step_nm'),
      ))),
    };
  },
  'optics/fresnel#fresnelDielectric': i => {
    const n1 = num(i, 'nIncident');
    const n2 = num(i, 'nTransmitted');
    return {
      brewster_deg: optics.brewsterAngle_deg(n1, n2),
      dielectric_pct: nums(i, 'angles_deg').map(a => {
        const { Rs, Rp, Ravg } = optics.fresnelDielectric(a, n1, n2);
        return [100 * Rs, 100 * Rp, 100 * Ravg];
      }),
      conductor_pct: (i.metals_n_k as [number, number][]).map(([n, k]) => 100 * optics.fresnelConductor(0, n, k).Ravg),
    };
  },
  'optics/pinhole#rayleighPinholeDiameter_mm': i => {
    const distance_mm = num(i, 'imageDistance_mm');
    const wavelength_nm = num(i, 'wavelength_nm');
    const rayleigh_mm = optics.rayleighPinholeDiameter_mm(distance_mm, wavelength_nm);
    const petzval_mm = optics.petzvalPinholeDiameter_mm(distance_mm, wavelength_nm);
    return { rayleigh_mm, rayleighF: distance_mm / rayleigh_mm, petzval_mm, petzvalF: distance_mm / petzval_mm };
  },
  'optics/raytrace#paraxialLens': i => {
    const [r1, r2] = nums(i, 'radii_mm');
    const thickness_mm = num(i, 'thickness_mm');
    const d = optics.paraxialLens([
      { radius_mm: r1!, gap_mm: thickness_mm, semiDiameter_mm: Infinity, mediumAfter: num(i, 'index') },
      { radius_mm: r2!, gap_mm: 0, semiDiameter_mm: Infinity, mediumAfter: 1 },
    ], num(i, 'wavelength_nm'));
    return { EFL_mm: d.EFL_mm, BFL_mm: d.BFL_mm, FFL_mm: d.FFL_mm, H1_mm: d.H1_mm, H2FromRear_mm: d.H2_mm - thickness_mm };
  },
  'optics/doubleGauss#doubleGaussParaxial': gaussTests,
  'optics/seidel#secondarySpectrum_mm': i => {
    const f_mm = num(i, 'f_mm');
    const crown_Vd = nums(i, 'crown_Vd');
    const crown_PgF = nums(i, 'crown_PgF');
    const flint_Vd = num(i, 'flint_Vd');
    return {
      componentFocalLengths_mm: optics.achromatPowers_mm_inv(f_mm, crown_Vd[0]!, flint_Vd).map(power => 1 / power),
      residual_mm: crown_Vd.map((vd, j) => optics.secondarySpectrum_mm(f_mm, vd, flint_Vd, crown_PgF[j]!, num(i, 'flint_PgF'))),
    };
  },
  'optics/doubleGauss#naturalVignetting': i => {
    const values = nums(i, 'angles_deg').map(optics.naturalVignetting);
    return { relative_pct: values.map(v => 100 * v), relative_EV: values.map(Math.log2) };
  },
  'optics/thinFilm#thinFilm': i => {
    const index = num(i, 'substrateIndex');
    const wavelength_nm = num(i, 'designWavelength_nm');
    const reflectance = (nm: number, layers: readonly optics.CoatingLayer[]) => optics.thinFilm(nm, 0, 1, index, layers).Ravg;
    const systemReflectance = [reflectance(wavelength_nm, []), reflectance(wavelength_nm, optics.MGF2_550NM), num(i, 'broadbandR')];
    return {
      reflectance_pct: nums(i, 'wavelengths_nm').map(nm =>
        [[], optics.MGF2_550NM, optics.QHQ_550NM].map(layers => 100 * reflectance(nm, layers))),
      throughput_pct: nums(i, 'interfaceCounts').map(count =>
        systemReflectance.map(r => 100 * optics.lensTransmission(r, count))),
    };
  },
  'optics/diffractionMtf#diffractionMtf': i => {
    const nm = num(i, 'wavelength_nm');
    const stops = nums(i, 'fNumbers');
    const frequencies = nums(i, 'frequencies_lp_mm');
    return {
      radius_um: stops.map(N => optics.airyRadius_um(nm, N)),
      cutoff_lp_mm: stops.map(N => optics.diffractionCutoff_lp_mm(nm, N)),
      MTF: stops.map(N => frequencies.map(lp => optics.diffractionMtf(lp, nm, N))),
    };
  },
  'camera/apertureDof#depthOfField_mm': i => camera.depthOfField_mm(num(i, 'f_mm'), num(i, 'N'), num(i, 'c_mm'), num(i, 's_mm')),
  'camera/apertureDof#tStop': i => {
    const w = num(i, 'sensor_w_mm');
    const h = num(i, 'sensor_h_mm');
    return {
      T_stop: camera.tStop(num(i, 'N'), num(i, 'tau')), diag_mm: Math.hypot(w, h),
      coc_1500_mm: camera.circleOfConfusion_mm(w, h, 1500), coc_1730_mm: camera.circleOfConfusion_mm(w, h, 1730),
    };
  },
  'camera/apertureDof#starburstCount': i => ({
    spikes_odd: camera.starburstCount(num(i, 'blades_odd')), spikes_even: camera.starburstCount(num(i, 'blades_even')),
  }),
  'camera/afPdafCdaf#pdafDisparity_um': i => {
    const disparity_dx_um = camera.pdafDisparity_um(num(i, 'defocus_dz_mm'), num(i, 'N_af'));
    return { disparity_dx_um, disparity_px: disparity_dx_um / num(i, 'pixel_pitch_um') };
  },
  'camera/ibisOis#cipaStabilization_stops': i => ({
    blur_tele_um: camera.angularShake_um(num(i, 'pitch_deg'), num(i, 'f_tele_mm')),
    blur_wide_um: camera.angularShake_um(num(i, 'pitch_deg'), num(i, 'f_wide_mm')),
    blur_macro_um: camera.translationShake_um(num(i, 'shift_Y_mm'), num(i, 'm_macro')),
    blur_portrait_um: camera.translationShake_um(num(i, 'shift_Y_mm'), num(i, 'm_portrait')),
    t_on_s: camera.stabilizedExposure_s(num(i, 't_off_s'), num(i, 'cipa_stops')),
  }),
  'camera/exposureIso#exposureValue_EV': i => {
    const iso = num(i, 'S_iso');
    const K = num(i, 'K_meter');
    const EV = camera.exposureValue_EV(num(i, 'N'), num(i, 't_exp_s'));
    return {
      EV_100: camera.exposureAtIso100_EV(num(i, 'N'), num(i, 't_exp_s'), iso),
      luminance_cd_m2: camera.reflectedLuminance_cd_m2(EV, iso, K),
      graycard_18_vs_12p5_EV: camera.meterCompensation_EV(.18, .125),
      K14_vs_K12p5_EV: camera.meterCompensation_EV(14, K),
    };
  },
  'camera/exposureIso#isoExposure_lx_s': i => {
    const h = camera.isoExposure_lx_s(num(i, 'S_sat'), num(i, 'SOS'));
    return { H_sat_lux_s: h.saturation_lx_s, H_sos_lux_s: h.output_lx_s, highlight_headroom_EV: h.headroom_EV };
  },
  'camera/shutterKinematics#focalPlaneShutter': i => {
    const s = camera.focalPlaneShutter(num(i, 'H_s_mm'), num(i, 'T_transit_ms'), num(i, 't_exp_ms'));
    return { curtain_v_m_s: s.curtainSpeed_m_s, slit_width_mm: s.slitWidth_mm, slit_fraction: s.slitFraction };
  },
  'camera/shutterKinematics#rollingShutterSkew': i => {
    const h_mm = num(i, 'H_s_mm');
    const f_Hz = camera.mainsFlicker_Hz(num(i, 'f_ac_Hz'));
    return Object.fromEntries(['nonstacked', 'stacked'].flatMap(mode => {
      const t_s = num(i, `T_read_${mode}_s`);
      const { skew_mm, angle_deg } = camera.rollingShutterSkew(h_mm, num(i, 'v_img_mm_s'), t_s);
      return [
        [`skew_${mode}_mm`, skew_mm], [`angle_${mode}_deg`, angle_deg],
        [`bands_${mode}_100Hz`, camera.flickerBands(h_mm, t_s, f_Hz).periods],
      ];
    }));
  },
  'camera/cmosPixel#microlensShift': i => camera.microlensShift(num(i, 'h_mm'), num(i, 'd_xp_mm'), num(i, 'H_phys_um'), num(i, 'n_eff')),
  'camera/cmosPixel#siliconAbsorbedFraction': i => Object.fromEntries([450, 550, 650].flatMap(nm => {
    const alpha = num(i, `alpha_${nm}_cm`);
    return [
      [`L_${nm}_um`, camera.siliconAbsorptionDepth_um(alpha)],
      [`abs_frac_${nm}`, camera.siliconAbsorbedFraction(alpha, num(i, 'thickness_um'))],
    ];
  })),
  'camera/emva1288#conversionMode': i => {
    const chain = num(i, 'v_noise_chain_uV');
    const sourceFollower = num(i, 'v_noise_sf_uV');
    const low = camera.conversionMode(num(i, 'C_fd_LCG_fF'), 1, chain, sourceFollower);
    const high = camera.conversionMode(num(i, 'C_fd_HCG_fF'), 1, chain, sourceFollower);
    return {
      CG_LCG_uV_per_e: low.gain_uV_per_e, CG_HCG_uV_per_e: high.gain_uV_per_e,
      v_noise_total_uV: Math.hypot(chain, sourceFollower), read_noise_LCG_e: low.readNoise_e, read_noise_HCG_e: high.readNoise_e,
    };
  },
  'camera/emva1288#emva1288': emvaFixture,
  'camera/emva1288#darkCurrent_e_s': i => ({
    I_dark_48C_e_s: camera.darkCurrent_e_s(num(i, 'I_dark_20C_e_s'), num(i, 'T0_C'), num(i, 'T_C'), num(i, 'T_double_C')),
  }),
};
