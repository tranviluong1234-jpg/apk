package com.viluong.ai.business;

import android.os.Bundle;
import android.service.voice.VoiceInteractionSession;
import android.service.voice.VoiceInteractionSessionService;

/**
 * Session factory for Android Digital Assistant invocations (Power button hold, corner swipe,
 * lock-screen assist shortcut, Bluetooth headset assist).
 */
public class ViLuongVoiceInteractionSessionService extends VoiceInteractionSessionService {
    @Override
    public VoiceInteractionSession onNewSession(Bundle args) {
        return new ViLuongVoiceInteractionSession(this);
    }
}
