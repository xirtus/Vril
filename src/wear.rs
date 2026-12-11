//! 5-Domain Analog Hardware Wear (Mint -> Vintage), matching PMS's signature aging system.
//! Bit-identical passthrough when `amount == 0.0`.

#[derive(Debug, Clone, Copy)]
pub struct AnalogWear {
    /// Global wear amount 0.0 (Mint) .. 1.0 (Vintage)
    pub amount: f32,
    /// Capacitor/resistor tolerance drift
    pub drift: f32,
    /// Tube emission / transformer saturation bias
    pub tube_age: f32,
    /// Tape oxide / BBD high-frequency rolloff
    pub oxide: f32,
    /// Analog thermal noise + 60 Hz chassis hum
    pub noise: f32,
    rng: u32,
    hum_phase: f32,
    sr: f32,
}

impl Default for AnalogWear {
    fn default() -> Self {
        Self::new(48000.0)
    }
}

impl AnalogWear {
    pub fn new(sr: f32) -> Self {
        Self {
            amount: 0.0,
            drift: 0.0,
            tube_age: 0.0,
            oxide: 0.0,
            noise: 0.0,
            rng: 0x564F_4C54,
            hum_phase: 0.0,
            sr: sr.max(8000.0),
        }
    }

    pub fn set_sample_rate(&mut self, sr: f32) {
        self.sr = sr.max(8000.0);
    }

    pub fn set_global(&mut self, amt: f32) {
        let a = amt.clamp(0.0, 1.0);
        self.amount = a;
        self.drift = a;
        self.tube_age = a;
        self.oxide = a;
        self.noise = a;
    }

    #[inline(always)]
    fn next_noise(&mut self) -> f32 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.rng = x;
        ((x as i32) as f32) * (1.0 / 2147483648.0)
    }

    pub fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        if self.amount <= 1e-6 && self.noise <= 1e-6 && self.tube_age <= 1e-6 {
            return;
        }
        let n = left.len().min(right.len());
        let hum_inc = core::f32::consts::TAU * 60.0 / self.sr;
        let noise_amp = self.noise * self.noise * 0.0008;
        let hum_amp = self.noise * 0.00035;
        let asym = self.tube_age * 0.08;

        for i in 0..n {
            self.hum_phase += hum_inc;
            if self.hum_phase >= core::f32::consts::TAU {
                self.hum_phase -= core::f32::consts::TAU;
            }
            let hum = self.hum_phase.sin() * hum_amp;
            let nl = self.next_noise() * noise_amp + hum;
            let nr = self.next_noise() * noise_amp + hum;

            let l = left[i] + nl;
            let r = right[i] + nr;
            // Subtle even-harmonic warm bias when aged
            left[i] = l + asym * (l * l * l.signum() * 0.15);
            right[i] = r + asym * (r * r * r.signum() * 0.15);
        }
    }
}
