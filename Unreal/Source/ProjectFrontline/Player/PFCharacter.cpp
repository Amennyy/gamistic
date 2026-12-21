#include "Player/PFCharacter.h"

#include "Camera/CameraComponent.h"
#include "Combat/PFHealthComponent.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/World.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "GameModes/PFTDMGameMode.h"
#include "Net/UnrealNetwork.h"
#include "Player/PFPlayerController.h"
#include "Player/PFPlayerState.h"
#include "ProjectFrontline.h"
#include "TimerManager.h"
#include "Weapons/PFWeaponComponent.h"
#include "Weapons/PFWeaponDataAsset.h"

APFCharacter::APFCharacter()
{
	PrimaryActorTick.bCanEverTick = true;

	// Capsule: 36 cm radius, 180 cm tall - matches the web prototype's hitbox.
	GetCapsuleComponent()->InitCapsuleSize(36.f, 90.f);

	bUseControllerRotationPitch = false;	// the camera handles pitch
	bUseControllerRotationYaw = true;
	bUseControllerRotationRoll = false;

	UCharacterMovementComponent* Move = GetCharacterMovement();
	Move->MaxWalkSpeed = 440.f;			// 4.4 m/s
	Move->MaxWalkSpeedCrouched = 230.f;
	Move->JumpZVelocity = 550.f;
	Move->GravityScale = 1.99f;			// 1946 cm/s^2 -> ~78 cm jump apex
	Move->AirControl = 0.22f;
	Move->GroundFriction = 8.f;
	Move->BrakingDecelerationWalking = 2048.f;
	Move->BrakingDecelerationFalling = 200.f;
	Move->NavAgentProps.bCanCrouch = true;
	Move->SetCrouchedHalfHeight(58.f);
	Move->bCanWalkOffLedgesWhenCrouching = true;

	BaseEyeHeight = 72.f;				// 90 + 72 = 162 cm eye height

	FirstPersonCamera = CreateDefaultSubobject<UCameraComponent>(TEXT("FirstPersonCamera"));
	FirstPersonCamera->SetupAttachment(GetCapsuleComponent());
	FirstPersonCamera->SetRelativeLocation(FVector(0.f, 0.f, 72.f));
	FirstPersonCamera->bUsePawnControlRotation = true;
	FirstPersonCamera->SetFieldOfView(DefaultFov);

	FirstPersonArms = CreateDefaultSubobject<USkeletalMeshComponent>(TEXT("FirstPersonArms"));
	FirstPersonArms->SetupAttachment(FirstPersonCamera);
	FirstPersonArms->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	FirstPersonArms->SetCastShadow(false);
	FirstPersonArms->bCastDynamicShadow = false;
	FirstPersonArms->SetOnlyOwnerSee(true);
	FirstPersonArms->SetRelativeLocation(FVector(20.f, 8.f, -14.f));

	// The third-person body is never drawn for the owning player.
	GetMesh()->SetOwnerNoSee(true);

	Weapon = CreateDefaultSubobject<UPFWeaponComponent>(TEXT("Weapon"));
	Weapon->SetupAttachment(FirstPersonCamera);

	Health = CreateDefaultSubobject<UPFHealthComponent>(TEXT("Health"));
}

void APFCharacter::BeginPlay()
{
	Super::BeginPlay();
	Health->OnDeath.AddDynamic(this, &APFCharacter::HandleDeath);
	UpdateMovementSpeeds();
}

void APFCharacter::GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const
{
	Super::GetLifetimeReplicatedProps(OutLifetimeProps);
	DOREPLIFETIME(APFCharacter, bAiming);
	DOREPLIFETIME(APFCharacter, bSprinting);
	DOREPLIFETIME(APFCharacter, bSliding);
	DOREPLIFETIME(APFCharacter, bCrouchRequested);
	DOREPLIFETIME(APFCharacter, BotTeam);
}

void APFCharacter::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);

	// Sprint only while pushing forward, on the ground-ish, and not aiming.
	if (bWantsSprint && bAiming)
	{
		SetSprinting(false);
	}

	UpdateCamera(DeltaSeconds);
}

void APFCharacter::SetupPlayerInputComponent(UInputComponent* PlayerInputComponent)
{
	Super::SetupPlayerInputComponent(PlayerInputComponent);
	// Enhanced Input bindings live in the Blueprint child (BP_PFCharacter) so
	// designers can remap without a C++ merge; see DefaultInput.ini.
}

/* -------------------------------------------------------------------------- */
/* Movement intent                                                            */
/* -------------------------------------------------------------------------- */
void APFCharacter::SetSprinting(bool bNewSprinting)
{
	if (bAiming && bNewSprinting)
	{
		return;	// cannot sprint while aiming
	}
	bWantsSprint = bNewSprinting;
	bSprinting = bNewSprinting;
	if (bSprinting)
	{
		UnCrouch();
	}
	UpdateMovementSpeeds();

	if (GetLocalRole() < ROLE_Authority)
	{
		ServerSetSprinting(bNewSprinting);
	}
}

void APFCharacter::ServerSetSprinting_Implementation(bool bNewSprinting)
{
	bSprinting = bNewSprinting;
	UpdateMovementSpeeds();
}

void APFCharacter::SetAiming(bool bNewAiming)
{
	bAiming = bNewAiming;
	if (bAiming)
	{
		SetSprinting(false);
	}
	UpdateMovementSpeeds();
	if (GetLocalRole() < ROLE_Authority)
	{
		ServerSetAiming(bNewAiming);
	}
}

void APFCharacter::ServerSetAiming_Implementation(bool bNewAiming)
{
	bAiming = bNewAiming;
	UpdateMovementSpeeds();
}

void APFCharacter::SetCrouching(bool bNewCrouching)
{
	bCrouchRequested = bNewCrouching;
	if (bNewCrouching)
	{
		Crouch();
	}
	else
	{
		UnCrouch();
	}
	if (GetLocalRole() < ROLE_Authority)
	{
		ServerSetCrouching(bNewCrouching);
	}
}

void APFCharacter::ServerSetCrouching_Implementation(bool bNewCrouching)
{
	bCrouchRequested = bNewCrouching;
	bNewCrouching ? Crouch() : UnCrouch();
}

void APFCharacter::TrySlide()
{
	if (GetLocalRole() < ROLE_Authority)
	{
		ServerTrySlide();
		return;
	}

	const UWorld* World = GetWorld();
	if (!World || bSliding || !IsAlive())
	{
		return;
	}
	if (!bSprinting || GetCharacterMovement()->IsFalling())
	{
		return;
	}
	if (World->GetTimeSeconds() - LastSlideTime < SlideCooldown)
	{
		return;
	}

	LastSlideTime = World->GetTimeSeconds();
	bSliding = true;
	Crouch();

	FVector Direction = GetActorForwardVector();
	Direction.Z = 0.f;
	Direction.Normalize();
	LaunchCharacter(Direction * SlideSpeed, true, false);

	World->GetTimerManager().SetTimer(SlideTimer, this, &APFCharacter::EndSlide, SlideDuration, false);
}

void APFCharacter::ServerTrySlide_Implementation()
{
	TrySlide();
}

void APFCharacter::EndSlide()
{
	bSliding = false;
	if (!bCrouchRequested)
	{
		UnCrouch();
	}
}

void APFCharacter::UpdateMovementSpeeds()
{
	UCharacterMovementComponent* Move = GetCharacterMovement();
	if (!Move)
	{
		return;
	}
	float Speed = 440.f;
	if (bSprinting)
	{
		Speed = 670.f;
	}
	else if (bAiming)
	{
		Speed = 290.f;
	}
	else if (bIsCrouched)
	{
		Speed = 230.f;
	}
	Move->MaxWalkSpeed = Speed;
}

void APFCharacter::Landed(const FHitResult& Hit)
{
	Super::Landed(Hit);

	// Fall damage is server-authoritative, mirroring shared/movement.js.
	if (!HasAuthority() || !IsAlive())
	{
		return;
	}
	const float ImpactSpeed = FMath::Abs(GetCharacterMovement()->Velocity.Z);
	if (ImpactSpeed > FallDamageThreshold)
	{
		const float Damage = (ImpactSpeed - FallDamageThreshold) / FallDamageScale;
		Health->ApplyDamage(Damage, EPFHitZone::Limb, nullptr);
	}
}

/* -------------------------------------------------------------------------- */
/* Combat                                                                     */
/* -------------------------------------------------------------------------- */
void APFCharacter::StartFire()
{
	if (!IsAlive() || !Weapon)
	{
		return;
	}
	Health->ClearSpawnProtection();
	Weapon->StartFire();
}

void APFCharacter::StopFire()
{
	if (Weapon)
	{
		Weapon->StopFire();
	}
}

void APFCharacter::ReloadWeapon()
{
	if (IsAlive() && Weapon)
	{
		Weapon->Reload();
	}
}

void APFCharacter::EquipSlot(int32 Slot)
{
	if (IsAlive() && Weapon)
	{
		Weapon->EquipSlot(Slot);
	}
}

bool APFCharacter::IsAlive() const
{
	return Health && Health->IsAlive();
}

EPFTeam APFCharacter::GetTeam() const
{
	if (const APFPlayerState* PS = GetPFPlayerState())
	{
		return PS->GetTeam();
	}
	return BotTeam;
}

EPFStance APFCharacter::GetStance() const
{
	if (bSliding)
	{
		return EPFStance::Sliding;
	}
	return bIsCrouched ? EPFStance::Crouching : EPFStance::Standing;
}

float APFCharacter::GetCrosshairSpread01() const
{
	if (!Weapon)
	{
		return 0.f;
	}
	// Coarse 0..1 mapping for the HUD; the authoritative cone is server-side.
	return FMath::Clamp(GetCharacterMovement()->Velocity.Size2D() / 700.f, 0.f, 1.f);
}

void APFCharacter::PlayShotEffects(const FVector& TraceStart, const FVector& ImpactPoint, const FVector& ImpactNormal, EPFHitZone Zone)
{
	BP_OnShotEffects(TraceStart, ImpactPoint, ImpactNormal, Zone);
}

void APFCharacter::ClientNotifyDamaged_Implementation(float DamageAmount, const FVector_NetQuantize& FromLocation)
{
	BP_OnDamaged(DamageAmount, FromLocation);
}

void APFCharacter::ClientNotifyHitConfirm_Implementation(EPFHitZone Zone, float Damage, bool bLethal)
{
	BP_OnHitConfirm(Zone, Damage, bLethal);
}

void APFCharacter::ClientSetViewTargetOnDeath_Implementation()
{
	// The HUD switches to the death screen; the camera stays put for the
	// brief death cam beat.
}

/* -------------------------------------------------------------------------- */
/* Death                                                                      */
/* -------------------------------------------------------------------------- */
void APFCharacter::HandleDeath(AActor* Victim, AController* Killer, EPFHitZone Zone)
{
	if (!HasAuthority())
	{
		return;
	}

	if (APFPlayerController* PC = Cast<APFPlayerController>(GetController()))
	{
		PC->ClientNotifyDeath(Killer);
	}

	Weapon->StopFire();
	SetAiming(false);
	SetSprinting(false);

	if (UCharacterMovementComponent* Move = GetCharacterMovement())
	{
		Move->DisableMovement();
	}
	GetCapsuleComponent()->SetCollisionEnabled(ECollisionEnabled::NoCollision);

	// Ragdoll: the skeletal mesh takes over, the camera keeps looking at the world.
	GetMesh()->SetCollisionProfileName(TEXT("Ragdoll"));
	GetMesh()->SetSimulatePhysics(true);
	FirstPersonArms->SetVisibility(false);

	if (APFTDMGameMode* GameMode = GetWorld()->GetAuthGameMode<APFTDMGameMode>())
	{
		GameMode->NotifyPlayerKilled(this, Killer, Zone);
	}
}

APFPlayerState* APFCharacter::GetPFPlayerState() const
{
	return GetPlayerState<APFPlayerState>();
}

/* -------------------------------------------------------------------------- */
/* Camera                                                                     */
/* -------------------------------------------------------------------------- */
void APFCharacter::OnRep_AimState()
{
	UpdateMovementSpeeds();
}

void APFCharacter::OnRep_SprintState()
{
	UpdateMovementSpeeds();
}

void APFCharacter::UpdateCamera(float DeltaSeconds)
{
	if (!FirstPersonCamera || !IsLocallyControlled())
	{
		return;
	}

	const UPFWeaponDataAsset* Current = Weapon ? Weapon->GetCurrentWeapon() : nullptr;
	const float TargetAim = bAiming ? 1.f : 0.f;
	AimBlend = FMath::FInterpTo(AimBlend, TargetAim, DeltaSeconds, 12.f);

	float TargetFov = DefaultFov;
	if (bAiming)
	{
		TargetFov = Current ? (Current->bScoped ? ScopedFov : Current->AdsFieldOfView) : AimFov;
	}
	FirstPersonCamera->SetFieldOfView(FMath::Lerp(DefaultFov, TargetFov, AimBlend));

	// Recoil decays back toward the resting aim.
	if (!FMath::IsNearlyZero(AimRecoilPitch) || !FMath::IsNearlyZero(AimRecoilYaw))
	{
		const FVector2D Decay = FVector2D(AimRecoilPitch, AimRecoilYaw) * FMath::Clamp(DeltaSeconds * 7.2f, 0.f, 1.f);
		AddControllerPitchInput(-Decay.X);
		AddControllerYawInput(-Decay.Y);
		AimRecoilPitch -= Decay.X;
		AimRecoilYaw -= Decay.Y;
	}
}
