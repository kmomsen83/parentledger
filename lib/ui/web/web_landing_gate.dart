import 'package:flutter/material.dart';

import 'web_landing_gate_stub.dart'
    if (dart.library.html) 'web_landing_gate_web.dart' as gate;

/// Sends unsigned visitors to the static marketing page at `/landing`.
void redirectToMarketingLanding() => gate.redirectToMarketingLanding();

bool webSignInRequested() => gate.webSignInRequested();

/// True when the visitor followed an attorney-registration link.
bool webAttorneyRegisterRequested() => gate.webAttorneyRegisterRequested();

/// Brief loading state while the browser navigates to `/landing`.
class WebLandingRedirect extends StatefulWidget {
  const WebLandingRedirect({super.key});

  @override
  State<WebLandingRedirect> createState() => _WebLandingRedirectState();
}

class _WebLandingRedirectState extends State<WebLandingRedirect> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      redirectToMarketingLanding();
    });
  }

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      backgroundColor: Color(0xfff8fafc),
      body: Center(
        child: SizedBox(
          width: 28,
          height: 28,
          child: CircularProgressIndicator(strokeWidth: 2.5),
        ),
      ),
    );
  }
}
