#include "Weapons/PFWeaponComponent.h"

#include "Combat/PFHealthComponent.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/Controller.h"
#include "GameFramework/Pawn.h"
#include "Net/UnrealNetwork.h"
#include "Player/PFCharacter.h"
#include "Player/PFPlayerState.h"
#include "ProjectFrontline.h"
#include "TimerManager.h"
#include "Weapons/PFWeaponDataAsset.h"

UPFWeaponComponent::UPFWeaponComponent()
{
	PrimaryComponentTick.bCanEverTick = false;
	SetIsReplicatedByDefault(true);
}

void UPFWeaponComponent::BeginPlay()
{
	Super::BeginPlay();

	if (GetOwner() && GetOwner()->HasAuthority())
	{
		CurrentSlot = 0;
		MagazineAmmo.Reset();
		ReserveAmmo.Reset();
		for (const UPFWeaponDataAsset* Weapon : DefaultLoadout)
		{
			MagazineAmmo.Add(Weapon ? Weapon->MagazineSize : 0);
			ReserveAmmo.Add(Weapon ? Weapon->ReserveAmmo : 0);
		}
		bReloading = false;
		OnRep_WeaponState();
	}
}

void UPFWeaponComponent::EndPlay(const EEndPlayReason::Type EndPlayReason)
{
	if (UWorld* World = GetWorld())
	{
		World->GetTimerManager().ClearTimer(AutoFireTimer);
		World->GetTimerManager().ClearTimer(ReloadTimer);
	}
	Super::EndPlay(EndPlayReason);
}

void UPFWeaponComponent::GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const
{
	Super::GetLifetimeReplicatedProps(OutLifetimeProps);
	DOREPLIFETIME(UPFWeaponComponent, CurrentSlot);
	DOREPLIFETIME(UPFWeaponComponent, MagazineAmmo);
	DOREPLIFETIME(UPFWeaponComponent, ReserveAmmo);
	DOREPLIFETIME(UPFWeaponComponent, bReloading);
	DOREPLIFETIME(UPFWeaponComponent, ReloadStartServerTime);
	DOREPLIFETIME(UPFWeaponComponent, ReloadEndServerTime);
}

APFCharacter* UPFWeaponComponent::GetOwnerCharacter() const
{
	return Cast<APFCharacter>(GetOwner());
}

UPFWeaponDataAsset* UPFWeaponComponent::GetCurrentWeapon() const
{
	return DefaultLoadout.IsValidIndex(CurrentSlot) ? DefaultLoadout[CurrentSlot] : nullptr;
}

int32 UPFWeaponComponent::GetMagazineAmmo() const
{
	return MagazineAmmo.IsValidIndex(CurrentSlot) ? MagazineAmmo[CurrentSlot] : 0;
}

int32 UPFWeaponComponent::GetReserveAmmo() const
{
	return ReserveAmmo.IsValidIndex(CurrentSlot) ? ReserveAmmo[CurrentSlot] : 0;
}

float UPFWeaponComponent::GetReloadProgress() const
{
	if (!bReloading)
	{
		return 0.f;
	}
	const UWorld* World = GetWorld();
	if (!World)
	{
		return 0.f;
	}
	const float Now = World->GetServerWorldTimeSeconds();
	const float Span = FMath::Max(0.01f, ReloadEndServerTime - ReloadStartServerTime);
	return FMath::Clamp((Now - ReloadStartServerTime) / Span, 0.f, 1.f);
}

/* -------------------------------------------------------------------------- */
/* Input path                                                                  */
/* -------------------------------------------------------------------------- */
void UPFWeaponComponent::StartFire()
{
	if (bTriggerHeld)
	{
		return;
	}
	bTriggerHeld = true;

	if (GetOwner() && GetOwner()->GetLocalRole() == ROLE_Authority)
	{
		FireOnce();
	}
	else
	{
		ServerStartFire();
		OnLocalShotFX(GetOwnerCharacter() && GetOwnerCharacter()->IsAiming());
	}
}

void UPFWeaponComponent::StopFire()
{
	if (!bTriggerHeld)
	{
		return;
	}
	bTriggerHeld = false;

	if (GetOwner() && GetOwner()->GetLocalRole() == ROLE_Authority)
	{
		if (UWorld* World = GetWorld())
		{
			World->GetTimerManager().ClearTimer(AutoFireTimer);
		}
		return;
	}
	ServerStopFire();
}

void UPFWeaponComponent::Reload()
{
	if (GetOwner() && GetOwner()->GetLocalRole() == ROLE_Authority)
	{
		ServerReload_Implementation();
		return;
	}
	ServerReload();
}

void UPFWeaponComponent::EquipSlot(int32 Slot)
{
	if (GetOwner() && GetOwner()->GetLocalRole() == ROLE_Authority)
	{
		ServerEquipSlot_Implementation(Slot);
		return;
	}
	ServerEquipSlot(Slot);
}

void UPFWeaponComponent::ServerStartFire_Implementation()
{
	StartFire();
	if (UPFWeaponDataAsset* Weapon = GetCurrentWeapon())
	{
		if (Weapon->FireMode == EPFFireMode::Automatic)
		{
			GetWorld()->GetTimerManager().SetTimer(
				AutoFireTimer, this, &UPFWeaponComponent::AutoFireTick,
				Weapon->GetShotInterval(), true);
		}
	}
}

void UPFWeaponComponent::ServerStopFire_Implementation()
{
	StopFire();
}

void UPFWeaponComponent::AutoFireTick()
{
	if (!bTriggerHeld)
	{
		GetWorld()->GetTimerManager().ClearTimer(AutoFireTimer);
		return;
	}
	FireOnce();
}

/* -------------------------------------------------------------------------- */
/* Reload                                                                      */
/* -------------------------------------------------------------------------- */
void UPFWeaponComponent::ServerReload_Implementation()
{
	UPFWeaponDataAsset* Weapon = GetCurrentWeapon();
	if (!Weapon || bReloading || !MagazineAmmo.IsValidIndex(CurrentSlot) || !ReserveAmmo.IsValidIndex(CurrentSlot))
	{
		return;
	}
	if (MagazineAmmo[CurrentSlot] >= Weapon->MagazineSize || ReserveAmmo[CurrentSlot] <= 0)
	{
		return;
	}

	const bool bEmpty = MagazineAmmo[CurrentSlot] == 0;
	bReloading = true;
	ReloadStartServerTime = GetWorld()->GetServerWorldTimeSeconds();
	ReloadEndServerTime = ReloadStartServerTime + (bEmpty ? Weapon->ReloadEmptyTime : Weapon->ReloadTime);

	GetWorld()->GetTimerManager().ClearTimer(ReloadTimer);
	GetWorld()->GetTimerManager().SetTimer(
		ReloadTimer, this, &UPFWeaponComponent::FinishReload,
		FMath::Max(0.01f, ReloadEndServerTime - ReloadStartServerTime), false);

	OnRep_WeaponState();
}

void UPFWeaponComponent::FinishReload()
{
	UPFWeaponDataAsset* Weapon = GetCurrentWeapon();
	if (!Weapon || !MagazineAmmo.IsValidIndex(CurrentSlot))
	{
		bReloading = false;
		return;
	}
	const int32 Needed = Weapon->MagazineSize - MagazineAmmo[CurrentSlot];
	const int32 Taken = FMath::Min(Needed, ReserveAmmo[CurrentSlot]);
	MagazineAmmo[CurrentSlot] += Taken;
	ReserveAmmo[CurrentSlot] -= Taken;
	bReloading = false;
	OnRep_WeaponState();
}

void UPFWeaponComponent::ServerEquipSlot_Implementation(int32 Slot)
{
	if (!DefaultLoadout.IsValidIndex(Slot) || Slot == CurrentSlot || bReloading)
	{
		return;
	}
	CurrentSlot = Slot;
	BloomShots = 0;
	ShotIndex = 0;

	// Equip time becomes a fire-rate gate so swapping cannot skip a reload.
	const UPFWeaponDataAsset* Weapon = GetCurrentWeapon();
	const float EquipDelay = Weapon ? Weapon->EquipTime : 0.4f;
	NextFireServerTime = FMath::Max(NextFireServerTime, GetWorld()->GetServerWorldTimeSeconds() + EquipDelay);
	OnRep_WeaponState();
}

/* -------------------------------------------------------------------------- */
/* Shooting                                                                    */
/* -------------------------------------------------------------------------- */
FVector UPFWeaponComponent::GetTraceStart(FVector& OutDirection) const
{
	const APawn* Pawn = Cast<APawn>(GetOwner());
	if (!Pawn)
	{
		OutDirection = FVector::ForwardVector;
		return FVector::ZeroVector;
	}
	FVector EyeLocation;
	FRotator EyeRotation;
	Pawn->GetActorEyesViewPoint(EyeLocation, EyeRotation);
	OutDirection = EyeRotation.Vector();
	return EyeLocation;
}

float UPFWeaponComponent::CurrentSpreadDegrees() const
{
	const UPFWeaponDataAsset* Weapon = GetCurrentWeapon();
	const APFCharacter* Character = GetOwnerCharacter();
	if (!Weapon || !Character)
	{
		return 0.f;
	}

	float Spread = Character->IsAiming() ? Weapon->AdsSpreadDegrees : Weapon->HipSpreadDegrees;

	if (const ACharacter* AsCharacter = Cast<ACharacter>(Character))
	{
		if (AsCharacter->GetCharacterMovement()->IsFalling())
		{
			Spread = FMath::Max(Spread, Weapon->AirborneSpreadDegrees);
		}
		else if (AsCharacter->GetVelocity().Size2D() > 150.f)
		{
			Spread += Weapon->MovingSpreadPenalty;
		}
	}

	const float Bloom = FMath::Min(Weapon->MaxBloom, BloomShots * Weapon->BloomPerShot);
	return FMath::Max(0.02f, Spread + Bloom);
}

EPFHitZone UPFWeaponComponent::ZoneFromHit(const FHitResult& Hit, const AActor* HitActor) const
{
	if (!HitActor)
	{
		return EPFHitZone::Environment;
	}

	static const FName HeadBones[] = { TEXT("head"), TEXT("neck_01") };
	static const FName LimbBones[] = {
		TEXT("hand_l"), TEXT("hand_r"), TEXT("lowerarm_l"), TEXT("lowerarm_r"),
		TEXT("calf_l"), TEXT("calf_r"), TEXT("foot_l"), TEXT("foot_r")
	};

	for (const FName& Bone : HeadBones)
	{
		if (Hit.BoneName == Bone)
		{
			return EPFHitZone::Head;
		}
	}
	for (const FName& Bone : LimbBones)
	{
		if (Hit.BoneName == Bone)
		{
			return EPFHitZone::Limb;
		}
	}

	// Placeholder meshes: split by relative height so prototypes still work.
	const float HalfHeight = HitActor->GetSimpleCollisionHalfHeight();
	const float Base = HitActor->GetActorLocation().Z - HalfHeight;
	const float Ratio = HalfHeight > KINDA_SMALL_NUMBER
		? (Hit.Location.Z - Base) / (HalfHeight * 2.f)
		: 0.5f;
	if (Ratio > 0.86f)
	{
		return EPFHitZone::Head;
	}
	if (Ratio < 0.5f)
	{
		return EPFHitZone::Limb;
	}
	return EPFHitZone::Torso;
}

void UPFWeaponComponent::FireOnce()
{
	UWorld* World = GetWorld();
	UPFWeaponDataAsset* Weapon = GetCurrentWeapon();
	APawn* Pawn = Cast<APawn>(GetOwner());
	if (!World || !Weapon || !Pawn || bReloading || !bTriggerHeld)
	{
		return;
	}

	const float Now = World->GetServerWorldTimeSeconds();
	if (Now < NextFireServerTime)
	{
		return;	// fire-rate violation: rejected silently
	}
	if (!MagazineAmmo.IsValidIndex(CurrentSlot) || MagazineAmmo[CurrentSlot] <= 0)
	{
		ServerReload_Implementation();
		return;
	}

	NextFireServerTime = Now + Weapon->GetShotInterval();
	MagazineAmmo[CurrentSlot] -= 1;
	BloomShots = FMath::Min(BloomShots + 1, 12);

	FPFRecoilStep RecoilStep;
	if (Weapon->RecoilPattern.Num() > 0)
	{
		RecoilStep = Weapon->RecoilPattern[ShotIndex % Weapon->RecoilPattern.Num()];
		RecoilStep.Yaw += FMath::FRandRange(-Weapon->HorizontalRecoilRandom, Weapon->HorizontalRecoilRandom);
	}
	ShotIndex += 1;

	FVector Direction;
	const FVector Start = GetTraceStart(Direction);
	Direction = FMath::VRandCone(Direction, FMath::DegreesToRadians(CurrentSpreadDegrees()));

	FCollisionQueryParams Params(SCENE_QUERY_STAT(PFFire), true, Pawn);
	FHitResult Hit;
	FPFShotResult Result;

	if (World->LineTraceSingleByChannel(Hit, Start, Start + Direction * TraceDistance, ECC_Visibility, Params))
	{
		Result.bHit = true;
		Result.ImpactPoint = Hit.ImpactPoint;
		Result.ImpactNormal = Hit.ImpactNormal;
		Result.HitActor = Hit.GetActor();
		Result.Zone = ZoneFromHit(Hit, Hit.GetActor());

		APawn* VictimPawn = Cast<APawn>(Hit.GetActor());
		AController* InstigatorController = Pawn->GetController();
		const APFCharacter* VictimCharacter = Cast<APFCharacter>(VictimPawn);
		const APFCharacter* ShooterCharacter = GetOwnerCharacter();

		const bool bFriendly = VictimCharacter && ShooterCharacter &&
			VictimCharacter->GetTeam() != EPFTeam::None &&
			VictimCharacter->GetTeam() == ShooterCharacter->GetTeam();

		if (VictimCharacter && !bFriendly && Result.Zone != EPFHitZone::Environment)
		{
			const float Falloff = Hit.Distance <= Weapon->RangeStart
				? 1.f
				: FMath::GetMappedRangeValueClamped(
					FVector2D(Weapon->RangeStart, Weapon->RangeEnd),
					FVector2D(1.f, Weapon->MinDamageScale), Hit.Distance);

			float Multiplier = 1.f;
			if (Result.Zone == EPFHitZone::Head) Multiplier = Weapon->HeadshotMultiplier;
			else if (Result.Zone == EPFHitZone::Limb) Multiplier = Weapon->LimbMultiplier;

			Result.Damage = Weapon->Damage * Falloff * Multiplier;

			if (UPFHealthComponent* Health = VictimPawn->FindComponentByClass<UPFHealthComponent>())
			{
				Result.bLethal = Health->ApplyDamage(Result.Damage, Result.Zone, InstigatorController);
			}
		}
	}
	else
	{
		Result.ImpactPoint = Start + Direction * TraceDistance;
		Result.ImpactNormal = -Direction;
	}

	MulticastShotFX(Start, Result.ImpactPoint, Result.ImpactNormal, Result.Zone, Result.bLethal, RecoilStep);
	OnRep_WeaponState();
}

void UPFWeaponComponent::MulticastShotFX_Implementation(
	const FVector_NetQuantize& TraceStart,
	const FVector_NetQuantize& ImpactPoint,
	const FVector_NetQuantizeNormal& ImpactNormal,
	EPFHitZone Zone,
	bool bLethal,
	FPFRecoilStep RecoilStep)
{
	// Blueprint owns the look (Niagara muzzle flash, tracer, impact decal, sound)
	// while C++ guarantees exactly one FX event per confirmed shot.
	if (const APFCharacter* Character = GetOwnerCharacter())
	{
		Character->PlayShotEffects(TraceStart, ImpactPoint, ImpactNormal, Zone);
		if (Character->IsLocallyControlled())
		{
			OnRecoil(RecoilStep, Character->IsAiming());
		}
	}
}

void UPFWeaponComponent::OnRep_WeaponState()
{
	OnAmmoChanged.Broadcast(GetMagazineAmmo(), GetReserveAmmo());
}
