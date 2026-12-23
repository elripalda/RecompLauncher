// The menu over a running game, as on a computer (ui/overlay.html): Resume, Take a Screenshot and Quit
// Game. A view of the game's own window and not a window, which would answer for the game which way
// the screen may turn. What it says comes from the launcher, in the player's language (ui/ios.js words).

#import "RLGuest.h"

static UIColor *rgb(int hex, double alpha) { return [UIColor colorWithRed:(hex >> 16 & 255) / 255. green:(hex >> 8 & 255) / 255. blue:(hex & 255) / 255. alpha:alpha]; }
static const int kInk = 0x05080d, kPaper = 0xf4f8fc, kCyan = 0x34f2e8, kRed = 0xff8a8a, kPink = 0xffb4b4, kDim = 0xa7b3c4;

static NSString *word(NSString *key) {
    NSDictionary *words = RLGuest.launch[@"menu"];
    NSString *is = [words isKindOfClass:NSDictionary.class] ? words[key] : nil;
    return [is isKindOfClass:NSString.class] ? is : @"";
}

// "42 min" or "1 h 5 min", as the launcher writes it.
static NSString *lasted(double secs) {
    NSString *h = @((long)secs / 3600).stringValue, *m = @(secs < 3600 ? MAX(1, (long)secs / 60) : (long)secs % 3600 / 60).stringValue;
    NSString *how = [word(secs < 3600 ? @"minutes" : @"hours") stringByReplacingOccurrencesOfString:@"{h}" withString:h];
    return [how stringByReplacingOccurrencesOfString:@"{m}" withString:m];
}

static UILabel *text(NSString *is, UIFont *font, UIColor *color) {
    UILabel *label = [UILabel new];
    label.text = is;
    label.font = font;
    label.textColor = color;
    label.adjustsFontSizeToFitWidth = YES;
    label.minimumScaleFactor = .7;
    return label;
}

// A button of the controller as it looks on the one in the player's hands.
static NSAttributedString *keys(NSArray<GCControllerButtonInput *> *buttons, double size) {
    NSMutableAttributedString *all = [NSMutableAttributedString new];
    for (GCControllerButtonInput *button in buttons) {
        NSString *name = button.sfSymbolsName;
        NSString *full = [name stringByAppendingString:@".fill"];
        UIImageSymbolConfiguration *look = [UIImageSymbolConfiguration configurationWithPointSize:size weight:UIImageSymbolWeightMedium];
        UIImage *picture = name ? ([UIImage systemImageNamed:full withConfiguration:look] ?: [UIImage systemImageNamed:name withConfiguration:look]) : nil;
        if (!picture) return nil;
        if (all.length) [all appendAttributedString:[[NSAttributedString alloc] initWithString:@" + "]];
        [all appendAttributedString:[NSAttributedString attributedStringWithAttachment:[NSTextAttachment textAttachmentWithImage:[picture imageWithRenderingMode:UIImageRenderingModeAlwaysTemplate]]]];
    }
    return all;
}

static UIStackView *stack(NSArray<UIView *> *views, UILayoutConstraintAxis axis, double gap) {
    UIStackView *made = [[UIStackView alloc] initWithArrangedSubviews:views];
    made.axis = axis;
    made.spacing = gap;
    if (axis == UILayoutConstraintAxisHorizontal) made.alignment = UIStackViewAlignmentCenter;
    made.translatesAutoresizingMaskIntoConstraints = NO;
    return made;
}

static void steps(GCExtendedGamepad *pad, NSString *where) {
    double t[8]; int n = 0;
    t[n++] = CACurrentMediaTime();
    NSString *name = pad.buttonA.sfSymbolsName;
    t[n++] = CACurrentMediaTime();
    UIImageSymbolConfiguration *look = [UIImageSymbolConfiguration configurationWithPointSize:17 weight:UIImageSymbolWeightSemibold];
    UIImage *a = [UIImage systemImageNamed:@"play.fill" withConfiguration:look];
    t[n++] = CACurrentMediaTime();
    UIImage *b = [UIImage systemImageNamed:@"camera.viewfinder" withConfiguration:look], *c = [UIImage systemImageNamed:@"xmark" withConfiguration:look];
    t[n++] = CACurrentMediaTime();
    NSAttributedString *d = keys(@[pad.buttonA, pad.buttonB], 20);
    t[n++] = CACurrentMediaTime();
    UIImage *e = [UIImage imageNamed:@"LaunchMark" inBundle:RLGuest.launcher withConfiguration:nil];
    t[n++] = CACurrentMediaTime();
    NSString *f = [NSDateFormatter localizedStringFromDate:NSDate.date dateStyle:NSDateFormatterNoStyle timeStyle:NSDateFormatterShortStyle];
    t[n++] = CACurrentMediaTime();
    CGSize g = [@"Resume" sizeWithAttributes:@{ NSFontAttributeName: [UIFont systemFontOfSize:17 weight:UIFontWeightSemibold] }];
    t[n++] = CACurrentMediaTime();
    NSLog(@"[RL] menu opened: %@: name %.0f, symbol %.0f, more %.0f, keys %.0f, mark %.0f, clock %.0f, font %.0f ms (%@ %d %f)", where, (t[1] - t[0]) * 1e3, (t[2] - t[1]) * 1e3, (t[3] - t[2]) * 1e3, (t[4] - t[3]) * 1e3, (t[5] - t[4]) * 1e3, (t[6] - t[5]) * 1e3, (t[7] - t[6]) * 1e3, name, a && b && c && d && e && f, g.width);
}

// ---- One of its three choices

@interface RLChoice : UIControl
@property (nonatomic, copy) dispatch_block_t act;
@property (nonatomic) UIColor *color, *on;
@property (nonatomic) UIImageView *icon;
@property (nonatomic) UILabel *label, *shortcut; // not "tag": every view has one, a number
@property (nonatomic) BOOL lit;
@end

@implementation RLChoice

+ (instancetype)choice:(NSString *)name icon:(NSString *)icon keys:(NSAttributedString *)keys danger:(BOOL)danger act:(dispatch_block_t)act {
    RLChoice *it = [self new];
    it.act = act;
    it.color = rgb(danger ? kRed : kPaper, 1);
    it.on = rgb(danger ? kPink : kPaper, 1);
    it.backgroundColor = rgb(danger ? kRed : kPaper, .08);
    it.layer.cornerRadius = 16;
    it.layer.cornerCurve = kCACornerCurveContinuous;
    it.icon = [[UIImageView alloc] initWithImage:[UIImage systemImageNamed:icon withConfiguration:[UIImageSymbolConfiguration configurationWithPointSize:17 weight:UIImageSymbolWeightSemibold]]];
    it.icon.contentMode = UIViewContentModeCenter;
    it.label = text(name, [UIFont systemFontOfSize:17 weight:UIFontWeightSemibold], it.color);
    it.shortcut = [UILabel new];
    it.shortcut.font = [UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];
    it.shortcut.attributedText = keys;
    [it.shortcut setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [it.shortcut setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    UIStackView *row = stack(@[it.icon, it.label, it.shortcut], UILayoutConstraintAxisHorizontal, 12);
    row.userInteractionEnabled = NO;
    [it addSubview:row];
    [NSLayoutConstraint activateConstraints:@[
        [it.icon.widthAnchor constraintEqualToConstant:26],
        [row.leadingAnchor constraintEqualToAnchor:it.leadingAnchor constant:16],
        [row.trailingAnchor constraintEqualToAnchor:it.trailingAnchor constant:-16],
        [row.topAnchor constraintEqualToAnchor:it.topAnchor],
        [row.bottomAnchor constraintEqualToAnchor:it.bottomAnchor],
        [it.heightAnchor constraintEqualToConstant:50],
    ]];
    it.isAccessibilityElement = YES;
    it.accessibilityLabel = name;
    it.accessibilityTraits = UIAccessibilityTraitButton;
    [it addTarget:it action:@selector(tapped) forControlEvents:UIControlEventTouchUpInside];
    it.lit = NO;
    return it;
}

- (void)tapped { self.act(); }

- (void)setLit:(BOOL)lit {
    _lit = lit;
    UIColor *ink = lit ? rgb(kInk, 1) : self.color;
    self.icon.tintColor = self.label.textColor = ink;
    self.shortcut.textColor = [ink colorWithAlphaComponent:.7];
}

@end

// ---- The menu

@interface RLMenuView : UIView
@property (nonatomic) UIView *panel, *light;
@property (nonatomic) NSArray<RLChoice *> *choices;
@property (nonatomic) NSInteger at;
@end

@implementation RLMenuView

- (instancetype)initWithFrame:(CGRect)frame pad:(GCExtendedGamepad *)pad {
    self = [super initWithFrame:frame];
    self.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    self.overrideUserInterfaceStyle = UIUserInterfaceStyleDark;
    self.backgroundColor = rgb(kInk, .38);
    self.accessibilityViewIsModal = YES;

    // As on a computer, and not iOS's glass: that blurs the game anew for each picture it draws.
    UIView *panel = [UIView new];
    panel.translatesAutoresizingMaskIntoConstraints = NO;
    panel.backgroundColor = rgb(0x090e18, .92);
    self.panel = panel;
    [self addSubview:panel];
    UIView *edge = [UIView new];
    edge.backgroundColor = rgb(kPaper, .14);
    edge.translatesAutoresizingMaskIntoConstraints = NO;
    [panel addSubview:edge];

    __weak RLMenuView *me = self;
    self.choices = @[
        [RLChoice choice:word(@"resume") icon:@"play.fill" keys:nil danger:NO act:^{ [RLMenu close]; }],
        [RLChoice choice:word(@"shot") icon:@"camera.viewfinder" keys:pad.buttonOptions ? keys(@[pad.buttonOptions, pad.rightShoulder], 15) : nil danger:NO act:^{ [me shoot]; }],
        [RLChoice choice:word(@"quit") icon:@"xmark" keys:nil danger:YES act:^{ [me quit]; }],
    ];
    self.light = [UIView new];
    self.light.layer.cornerRadius = 19;
    self.light.layer.cornerCurve = kCACornerCurveContinuous;
    self.light.layer.borderWidth = 3;
    self.light.layer.borderColor = rgb(kCyan, .65).CGColor;
    UIStackView *list = stack(self.choices, UILayoutConstraintAxisVertical, 10);
    [list insertSubview:self.light atIndex:0];

    UIView *top = [self top], *hints = [self hints:pad];
    [panel addSubview:top];
    [panel addSubview:list];
    [panel addSubview:hints];
    UILayoutGuide *safe = self.safeAreaLayoutGuide;
    NSLayoutConstraint *wide = [panel.trailingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:360];
    wide.priority = UILayoutPriorityDefaultHigh;
    [NSLayoutConstraint activateConstraints:@[
        [panel.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
        [panel.topAnchor constraintEqualToAnchor:self.topAnchor],
        [panel.bottomAnchor constraintEqualToAnchor:self.bottomAnchor],
        wide,
        [panel.trailingAnchor constraintLessThanOrEqualToAnchor:self.trailingAnchor constant:-28],
        [edge.trailingAnchor constraintEqualToAnchor:panel.trailingAnchor],
        [edge.topAnchor constraintEqualToAnchor:panel.topAnchor],
        [edge.bottomAnchor constraintEqualToAnchor:panel.bottomAnchor],
        [edge.widthAnchor constraintEqualToConstant:1],
        [top.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:24],
        [top.trailingAnchor constraintEqualToAnchor:panel.trailingAnchor constant:-24],
        [top.topAnchor constraintEqualToAnchor:safe.topAnchor constant:24],
        [list.leadingAnchor constraintEqualToAnchor:top.leadingAnchor],
        [list.trailingAnchor constraintEqualToAnchor:top.trailingAnchor],
        [list.topAnchor constraintEqualToAnchor:top.bottomAnchor constant:20],
        [hints.leadingAnchor constraintEqualToAnchor:top.leadingAnchor],
        [hints.trailingAnchor constraintLessThanOrEqualToAnchor:top.trailingAnchor],
        [hints.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-12],
    ]];
    return self;
}

// RecompLauncher and the time, the game, and how long it's been played.
- (UIView *)top {
    UIImageView *mark = [[UIImageView alloc] initWithImage:[UIImage imageNamed:@"LaunchMark" inBundle:RLGuest.launcher withConfiguration:nil]];
    mark.contentMode = UIViewContentModeScaleAspectFit;
    [mark.widthAnchor constraintEqualToConstant:22].active = YES;
    [mark.heightAnchor constraintEqualToConstant:22].active = YES;
    UILabel *brand = text(@"RecompLauncher", [UIFont systemFontOfSize:15 weight:UIFontWeightBold], rgb(kPaper, 1));
    UILabel *clock = text([NSDateFormatter localizedStringFromDate:NSDate.date dateStyle:NSDateFormatterNoStyle timeStyle:NSDateFormatterShortStyle], [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold], rgb(0xdbe5ee, 1));
    [clock setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [clock setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    UIStackView *line = stack(@[mark, brand, clock], UILayoutConstraintAxisHorizontal, 9);

    UILabel *name = text(RLGuest.launch[@"name"], [UIFont systemFontOfSize:24 weight:UIFontWeightBold], rgb(kPaper, 1));
    double now = RLGuest.playing, before = [RLGuest.launch[@"total"] doubleValue];
    NSString *played = [[word(@"playing") stringByReplacingOccurrencesOfString:@"{time}" withString:lasted(now)] stringByReplacingOccurrencesOfString:@"{total}" withString:lasted(before + now)];
    UILabel *sub = text(played, [UIFont systemFontOfSize:14 weight:UIFontWeightMedium], rgb(kDim, 1));
    UIStackView *all = stack(@[line, name, sub], UILayoutConstraintAxisVertical, 3);
    [all setCustomSpacing:14 afterView:line];
    return all;
}

- (UIView *)hints:(GCExtendedGamepad *)pad {
    NSMutableArray<UIView *> *both = [NSMutableArray new];
    for (NSArray *hint in @[@[pad.buttonA, word(@"select")], @[pad.buttonB, word(@"game")]]) {
        UILabel *key = [UILabel new];
        key.attributedText = keys(@[hint[0]], 20);
        key.textColor = rgb(kPaper, 1);
        [both addObject:stack(@[key, text(hint[1], [UIFont systemFontOfSize:14 weight:UIFontWeightSemibold], rgb(0xc9d3e0, 1))], UILayoutConstraintAxisHorizontal, 8)];
    }
    return stack(both, UILayoutConstraintAxisHorizontal, 22);
}

- (void)layoutSubviews {
    [super layoutSubviews];
    [self.choices.firstObject.superview layoutIfNeeded];
    [self place];
}

- (void)place {
    self.light.frame = CGRectInset(self.choices[self.at].frame, -3, -3);
    self.light.backgroundColor = self.choices[self.at].on;
}

- (void)setAt:(NSInteger)at {
    _at = (at + self.choices.count) % self.choices.count;
    [self.choices enumerateObjectsUsingBlock:^(RLChoice *it, NSUInteger i, BOOL *stop) { it.lit = i == self->_at; }];
    [self place];
}

// Beside the panel is the game: back to it.
- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    if (![self.panel pointInside:[touches.anyObject locationInView:self.panel] withEvent:event]) [RLMenu close];
}

- (void)shoot {
    [RLMenu close];
    // Once the menu is out of the picture.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 350 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ [RLMenu shoot]; });
}

- (void)quit {
    self.userInteractionEnabled = NO;
    [RLGuest quit];
}

@end

@implementation RLMenu

static RLMenuView *shown;

+ (BOOL)open { return shown != nil; }

+ (void)openFor:(GCController *)controller {
    UIWindow *window = RLGuest.window;
    if (shown || !window || !word(@"resume").length) return;
    if (!word(@"ahead").length) steps(controller.extendedGamepad, @"as it opens");
    double t0 = CACurrentMediaTime();
    RLMenuView *view = [[RLMenuView alloc] initWithFrame:window.bounds pad:controller.extendedGamepad];
    double t1 = CACurrentMediaTime();
    shown = view;
    view.at = 0;
    [RLPads take];
    [RLGuest tellGame:RLPaused];
    [window addSubview:view];
    [view layoutIfNeeded];
    double t4 = CACurrentMediaTime();
    dispatch_async(dispatch_get_main_queue(), ^{ NSLog(@"[RL] menu opened: made %.0f, the rest %.0f, drawn %.0f ms", (t1 - t0) * 1e3, (t4 - t1) * 1e3, (CACurrentMediaTime() - t4) * 1e3); });
    view.alpha = 0;
    view.panel.transform = CGAffineTransformMakeTranslation(-40, 0);
    [UIView animateWithDuration:.24 delay:0 options:UIViewAnimationOptionCurveEaseOut | UIViewAnimationOptionAllowUserInteraction animations:^{
        view.alpha = 1;
        view.panel.transform = CGAffineTransformIdentity;
    } completion:nil];
}

+ (void)readyFor:(GCController *)controller {
    if (!word(@"ahead").length) return;
    GCExtendedGamepad *pad = controller.extendedGamepad;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{ steps(pad, @"ahead"); });
}

+ (void)close {
    RLMenuView *view = shown;
    if (!view) return;
    shown = nil;
    view.userInteractionEnabled = NO;
    [RLPads giveBack];
    [RLGuest tellGame:RLPlaying];
    [UIView animateWithDuration:.18 animations:^{
        view.alpha = 0;
        view.panel.transform = CGAffineTransformMakeTranslation(-40, 0);
    } completion:^(BOOL done) { [view removeFromSuperview]; }];
}

+ (void)drop {
    if (!shown) return;
    [shown removeFromSuperview];
    shown = nil;
    [RLPads giveBack];
}

+ (void)move:(NSInteger)by {
    RLMenuView *view = shown;
    [UIView animateWithDuration:.14 delay:0 options:UIViewAnimationOptionCurveEaseOut animations:^{ view.at += by; } completion:nil];
}

+ (void)pick { if (shown) shown.choices[shown.at].act(); }

// ---- Screenshots, to the player's photos

+ (void)shoot {
    UIWindow *window = RLGuest.window;
    if (!window) return;
    [RLGuest unsay];
    UIGraphicsImageRendererFormat *format = UIGraphicsImageRendererFormat.preferredFormat;
    format.opaque = YES;
    format.preferredRange = UIGraphicsImageRendererFormatRangeStandard;
    UIImage *picture = [[[UIGraphicsImageRenderer alloc] initWithBounds:window.bounds format:format] imageWithActions:^(UIGraphicsImageRendererContext *context) {
        [window drawViewHierarchyInRect:window.bounds afterScreenUpdates:YES];
    }];
    UIView *flash = [[UIView alloc] initWithFrame:window.bounds];
    flash.backgroundColor = UIColor.whiteColor;
    flash.alpha = .8;
    flash.userInteractionEnabled = NO;
    [window addSubview:flash];
    [UIView animateWithDuration:.35 animations:^{ flash.alpha = 0; } completion:^(BOOL done) { [flash removeFromSuperview]; }];
    // Exact, as a screenshot of iOS's own is. Making the file takes longer than a frame of the game.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        UIImage *exact = [UIImage imageWithData:UIImagePNGRepresentation(picture)];
        dispatch_async(dispatch_get_main_queue(), ^{ UIImageWriteToSavedPhotosAlbum(exact, self, @selector(kept:error:with:), NULL); });
    });
}

+ (void)kept:(UIImage *)picture error:(NSError *)error with:(void *)context {
    if (error) NSLog(@"[RL] a screenshot wasn't saved: %@", error);
    [RLGuest say:word(error ? @"refused" : @"saved")];
}

@end
